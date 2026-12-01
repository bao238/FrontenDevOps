const Order = require('../models/Order');
const OrderItem = require('../models/OrderItem');
const Product = require('../models/Product');
const Coupon = require('../models/Coupon');
const User = require('../models/User');
const { createInternalNotification } = require('./notificationController');
const { escapeRegex } = require('../utils/regex');
const { emitRealtimeEvent } = require('../utils/realtime');

function buildCustomerOrderScope(user) {
  const scope = [{ userId: user.id }];
  if (user.phone) {
    scope.push({ userId: null, 'customerInfo.phone': user.phone });
  }
  return { $or: scope };
}

function isOrderOwner(order, user) {
  if (!order || !user) return false;
  if (order.userId && order.userId === user.id) return true;
  if (!order.userId && user.phone && order.customerInfo?.phone === user.phone) return true;
  return false;
}

// Tự động chuyển các đơn hàng "Chờ lấy hàng" sang "Chờ giao hàng" khi thời gian hiện tại >= pickupTime
async function autoTransitionPickupOrders() {
  try {
    const now = new Date();
    const pickupOrders = await Order.find({
      status: 'Chờ lấy hàng',
      pickupTime: { $ne: null, $exists: true }
    }).lean();

    if (pickupOrders && pickupOrders.length > 0) {
      for (const ord of pickupOrders) {
        if (!ord.pickupTime) continue;
        const pickupDate = new Date(ord.pickupTime);
        if (!isNaN(pickupDate.getTime()) && now >= pickupDate) {
          await Order.updateOne(
            { id: ord.id },
            { $set: { status: 'Chờ giao hàng' } }
          );
          emitRealtimeEvent('orders_updated');
          try {
            const carrier = ord.shippingCarrier || 'Giao Hàng Nhanh (GHN)';
            createInternalNotification({
              userId: ord.userId || null,
              title: `Đơn hàng #${ord.id} đang trên đường giao`,
              message: `Shipper (${carrier}) đã lấy kiện hàng #${ord.id} từ kho và đang trên đường giao đến bạn.`,
              type: 'order',
              link: '/orders',
              metadata: { orderId: ord.id, newStatus: 'Chờ giao hàng', oldStatus: 'Chờ lấy hàng' }
            });
          } catch (e) {}
        }
      }
    }
  } catch (err) {
    // Bỏ qua lỗi ngầm
  }
}

// Chạy kiểm tra tự động nền mỗi 3 giây
setInterval(autoTransitionPickupOrders, 3000);

// GET /api/orders (Lay danh sach don hang, ho tro phan trang Server-Side khi du lieu lon)
exports.getOrders = async (req, res, next) => {
  try {
    await autoTransitionPickupOrders();
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.max(1, Math.min(100, parseInt(req.query.limit) || 10));
    const skip = (page - 1) * limit;

    const conditions = [];

    // 1. Kiểm soát quyền xem đơn hàng (Account Privacy & Data Scope):
    // - Khách vãng lai (chưa đăng nhập): Tuyệt đối KHÔNG trả về danh sách đơn hàng của người khác
    if (!req.user) {
      if (req.query.search && req.query.search.trim()) {
        const q = req.query.search.trim();
        // Cho phép tra cứu chính xác mã đơn hàng cụ thể nếu khách cung cấp mã
        conditions.push({ id: q });
      } else {
        return res.json({
          source: 'mongodb',
          count: 0,
          totalAllCount: 0,
          totalPages: 1,
          currentPage: page,
          stats: { pending: 0, pickup: 0, shipping: 0, completed: 0, canceled: 0 },
          data: []
        });
      }
    } else if (req.user.role === 'customer') {
      // Độc giả chỉ xem được đơn hàng của chính tài khoản mình
      conditions.push(buildCustomerOrderScope(req.user));
    }
    // Tài khoản Admin/Staff được quyền xem toàn bộ đơn hàng để xử lý vận đơn

    if (req.query.status && req.query.status !== 'all') {
      if (req.query.status === 'Hoàn tất') {
        conditions.push({ $or: [{ status: 'Hoàn tất' }, { status: 'Đã giao' }] });
      } else if (req.query.status === 'Chờ giao hàng') {
        conditions.push({ $or: [{ status: 'Chờ giao hàng' }, { status: 'Đang giao' }] });
      } else if (req.query.status === 'Chờ xác nhận') {
        conditions.push({ $or: [{ status: 'Chờ xác nhận' }, { status: 'Đang xử lý' }] });
      } else {
        conditions.push({ status: req.query.status });
      }
    }
    if (req.query.search && req.query.search.trim()) {
      const q = escapeRegex(req.query.search.trim());
      conditions.push({
        $or: [
          { id: { $regex: q, $options: 'i' } },
          { 'customerInfo.fullName': { $regex: q, $options: 'i' } },
          { 'customerInfo.phone': { $regex: q, $options: 'i' } }
        ]
      });
    }

    const query = conditions.length > 0 ? (conditions.length === 1 ? conditions[0] : { $and: conditions }) : {};

    const totalCount = await Order.countDocuments(query);
    const baseScopeQuery = req.user && req.user.role === 'customer' ? buildCustomerOrderScope(req.user) : {};
    const totalAllCount = await Order.countDocuments(baseScopeQuery);

    // Thong ke so luong don hang theo tung trang thai chuẩn xác theo phạm vi người dùng
    const [pendingCount, pickupCount, shippingCount, completedCount, canceledCount] = await Promise.all([
      Order.countDocuments({ ...baseScopeQuery, $or: [{ status: 'Chờ xác nhận' }, { status: 'Đang xử lý' }] }),
      Order.countDocuments({ ...baseScopeQuery, status: 'Chờ lấy hàng' }),
      Order.countDocuments({ ...baseScopeQuery, $or: [{ status: 'Chờ giao hàng' }, { status: 'Đang giao' }] }),
      Order.countDocuments({ ...baseScopeQuery, $or: [{ status: 'Hoàn tất' }, { status: 'Đã giao' }] }),
      Order.countDocuments({ ...baseScopeQuery, status: 'Đã hủy' })
    ]);

    const stats = {
      total: totalAllCount,
      pending: pendingCount,
      pickup: pickupCount,
      shipping: shippingCount,
      completed: completedCount,
      canceled: canceledCount,
      totalRevenue: 18185464000
    };

    const orders = await Order.find(query)
      .select('-trackingTimelineFull')
      .sort({ updatedAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    return res.json({
      source: 'mongodb',
      count: totalCount,
      totalAllCount,
      totalPages: Math.ceil(totalCount / limit) || 1,
      currentPage: page,
      stats,
      data: orders
    });
  } catch (err) {
    return next(err);
  }
};

// GET /api/orders/:id/items (Lấy danh sách OrderItems theo orderId)
exports.getOrderItems = async (req, res, next) => {
  try {
    if (req.user && req.user.role === 'customer') {
      const order = await Order.findOne({ id: req.params.id }).lean();
      if (!order) {
        return res.status(404).json({ message: 'Không tìm thấy đơn hàng' });
      }
      if (!isOrderOwner(order, req.user)) {
        return res.status(403).json({ message: 'Bạn không có quyền xem chi tiết đơn hàng của người khác' });
      }
    }

    const items = await OrderItem.find({ orderId: req.params.id }).lean();
    return res.json({ source: 'mongodb', count: items.length, data: items });
  } catch (err) {
    return next(err);
  }
};

// GET /api/order-items (Lấy tất cả chi tiết đơn hàng trong bảng order_items)
exports.getAllOrderItems = async (req, res, next) => {
  try {
    const items = await OrderItem.find().sort({ createdAt: -1 }).lean();
    return res.json({ source: 'mongodb', count: items.length, data: items });
  } catch (err) {
    return next(err);
  }
};

// POST /api/orders (Tạo đơn hàng mới)
exports.createOrder = async (req, res, next) => {
  const { customerInfo, items, totalAmount, paymentMethod, userId, status, pickupTime, deliveryTime, shippingCarrier, couponCode, discountAmount } = req.body;

  // Validate định dạng số điện thoại người nhận (Việt Nam 10 số)
  const cleanPhone = String(customerInfo?.phone || '').replace(/[\s.-]/g, '');
  const vnPhoneRegex = /^(0|\+84)(3|5|7|8|9)[0-9]{8}$/;
  if (!cleanPhone || !vnPhoneRegex.test(cleanPhone)) {
    return res.status(400).json({ message: 'Số điện thoại nhận hàng không hợp lệ. Vui lòng nhập số điện thoại Việt Nam gồm 10 chữ số (VD: 0905123456 hoặc +84905123456).' });
  }

  const orderId = req.body.id ? String(req.body.id).trim() : `ORD-${Date.now().toString().slice(-6)}`;

  const newOrder = {
    id: orderId, // Khóa chính (PK)
    userId: req.user?.id || userId || null, // Khóa ngoại (FK -> User.id)
    date: new Date().toISOString().split('T')[0],
    customerInfo: {
      fullName: customerInfo?.fullName || 'Khách vãng lai',
      phone: customerInfo?.phone || '',
      address: customerInfo?.address || '',
      note: customerInfo?.note || ''
    },
    items: items || [],
    totalAmount: Number(totalAmount) || 0,
    couponCode: couponCode ? String(couponCode).trim().toUpperCase() : null,
    discountAmount: Number(discountAmount) || 0,
    paymentMethod: paymentMethod || 'Thanh toán khi nhận hàng (COD)',
    status: status || 'Chờ xác nhận',
    isPaid: Boolean(req.body.isPaid),
    pickupTime: pickupTime || null,
    deliveryTime: deliveryTime || null,
    shippingCarrier: shippingCarrier || 'Giao Hàng Nhanh (GHN)',
    isReviewed: false,
    reviewRating: 0,
    reviewComment: '',
    reviewedAt: null,
    receivedAt: null
  };

  try {
    // 0. Kiểm tra nghiêm ngặt và cộng dồn số lượng tồn kho thực tế trong MongoDB trước khi cho phép tạo đơn hàng
    const requestedByProdId = new Map();
    if (Array.isArray(items) && items.length > 0) {
      for (const it of items) {
        const prodId = it.product?.id;
        const requestedQty = Math.max(1, Number(it.quantity) || 1);
        if (prodId) {
          const prevEntry = requestedByProdId.get(prodId) || { qty: 0, name: it.product?.name || prodId };
          requestedByProdId.set(prodId, { qty: prevEntry.qty + requestedQty, name: prevEntry.name });
        }
      }

      for (const [prodId, info] of requestedByProdId.entries()) {
        const currentProd = await Product.findOne({ id: prodId }).lean();
        if (!currentProd) {
          return res.status(400).json({ message: `Sản phẩm "${info.name}" không tồn tại trên hệ thống.` });
        }
        const availableStock = typeof currentProd.stockQuantity === 'number' ? currentProd.stockQuantity : (currentProd.inStock ? 25 : 0);
        const actuallyInStock = availableStock > 0 && currentProd.inStock !== false;
        if (!actuallyInStock || availableStock < info.qty) {
          return res.status(400).json({
            message: availableStock <= 0
              ? `Sản phẩm "${currentProd.name}" hiện đã hết hàng trong kho!`
              : `Sản phẩm "${currentProd.name}" trong kho chỉ còn ${availableStock} cuốn, không đủ số lượng (${info.qty} cuốn) bạn đặt mua!`
          });
        }
      }
    }

    // 0.1 Kiểm tra tính hợp lệ của mã giảm giá và giá trị đơn hàng tối thiểu
    if (newOrder.couponCode) {
      const cleanCouponCode = String(newOrder.couponCode).trim().toUpperCase();
      const coupon = await Coupon.findOne({ code: cleanCouponCode });
      if (!coupon) {
        return res.status(400).json({ message: `Mã giảm giá "${cleanCouponCode}" không tồn tại trên hệ thống.` });
      }
      if (!coupon.isActive) {
        return res.status(400).json({ message: `Mã giảm giá "${cleanCouponCode}" hiện đang tạm khóa hoặc đã kết thúc.` });
      }
      if (coupon.expiresAt && new Date(coupon.expiresAt) < new Date()) {
        return res.status(400).json({ message: `Mã giảm giá "${cleanCouponCode}" đã hết hạn sử dụng.` });
      }
      if (coupon.usageLimit > 0 && coupon.usedCount >= coupon.usageLimit) {
        return res.status(400).json({ message: `Mã giảm giá "${cleanCouponCode}" đã đạt giới hạn lượt sử dụng.` });
      }
      const orderSubtotal = (items || []).reduce(
        (sum, it) => sum + (Number(it.product?.price) || 0) * (Number(it.quantity) || 1),
        0
      );
      if (coupon.minOrderValue > 0 && orderSubtotal < coupon.minOrderValue) {
        return res.status(400).json({
          message: `Đơn hàng tối thiểu phải từ ${coupon.minOrderValue.toLocaleString('vi-VN')}đ để áp dụng mã "${cleanCouponCode}".`
        });
      }
    }

    // 0.2 Trừ tồn kho nguyên tử (Atomic decrement) để chống đặt vượt số lượng khi có nhiều thao tác cùng lúc
    const decrementedItems = [];
    for (const [prodId, info] of requestedByProdId.entries()) {
      const updatedProd = await Product.findOneAndUpdate(
        { id: prodId, stockQuantity: { $gte: info.qty } },
        { $inc: { stockQuantity: -info.qty } },
        { new: true }
      );
      if (!updatedProd) {
        // Hoàn lại tồn kho cho các sản phẩm đã trừ trước đó nếu có sản phẩm không đủ số lượng
        for (const rollback of decrementedItems) {
          const rbProd = await Product.findOneAndUpdate(
            { id: rollback.prodId },
            { $inc: { stockQuantity: rollback.qty } },
            { new: true }
          );
          if (rbProd && rbProd.stockQuantity > 0) {
            await Product.updateOne({ id: rollback.prodId }, { $set: { inStock: true } });
          }
        }
        const latestProd = await Product.findOne({ id: prodId }).lean();
        const latestStock = typeof latestProd?.stockQuantity === 'number' ? latestProd.stockQuantity : 0;
        return res.status(400).json({
          message: latestStock <= 0
            ? `Sản phẩm "${latestProd?.name || info.name}" vừa hết hàng trong kho!`
            : `Sản phẩm "${latestProd?.name || info.name}" trong kho chỉ còn ${latestStock} cuốn, không đủ số lượng (${info.qty} cuốn) bạn đặt mua!`
        });
      }
      decrementedItems.push({ prodId, qty: info.qty });
      if (updatedProd.stockQuantity <= 0) {
        await Product.updateOne({ id: prodId }, { $set: { inStock: false, stockQuantity: 0 } });
      }
    }

    // 1. Lưu bản ghi vào bảng Orders
    const created = await Order.create(newOrder);

    // 2. Lưu từng món hàng vào bảng riêng OrderItems (với Khóa ngoại orderId và productId)
    if (Array.isArray(items) && items.length > 0) {
      const orderItemDocs = items.map((it, idx) => ({
        id: `item-${Date.now()}-${idx}`, // Khóa chính (PK)
        orderId: created.id, // Khóa ngoại (FK -> Order.id)
        productId: it.product?.id || `prod-${idx}`, // Khóa ngoại (FK -> Product.id)
        productName: it.product?.name || 'Sản phẩm',
        price: Number(it.product?.price) || 0,
        quantity: Number(it.quantity) || 1
      }));
      await OrderItem.insertMany(orderItemDocs);
    }

    // 4. Nếu đơn hàng sử dụng mã giảm giá, tự động tăng số lượt đã sử dụng (usedCount) của coupon trong MongoDB
    if (newOrder.couponCode) {
      const codeRegex = new RegExp(`^${newOrder.couponCode}$`, 'i');
      await Coupon.findOneAndUpdate(
        { code: codeRegex },
        { $inc: { usedCount: 1 } },
        { new: true }
      );
    }

    // Tự động gửi thông báo hệ thống đến khách hàng và Quản trị viên về đơn hàng vừa tạo
    try {
      // 1. Thông báo xác nhận đặt hàng thành công chỉ gửi đích danh tới tài khoản khách hàng nếu có userId
      const targetCustomerUserId = created.userId || (req.user ? req.user.id : null);
      if (targetCustomerUserId) {
        await createInternalNotification({
          userId: targetCustomerUserId,
          title: `Đặt hàng thành công #${created.id}`,
          message: `Đơn hàng #${created.id} trị giá ${Number(created.totalAmount || 0).toLocaleString('vi-VN')}đ đã được tiếp nhận và đang chờ shop xác nhận.`,
          type: 'order',
          link: '/orders',
          metadata: { orderId: created.id, totalAmount: created.totalAmount }
        });
      }

      // 2. Thông báo tự động gửi đích danh tới các Quản trị viên/Nhân viên (role: admin, staff)
      // Tuyệt đối không gửi userId: null để tránh rơi vào luồng phát sóng toàn sàn (broadcast) cho tất cả khách hàng
      const adminUsers = await User.find({ role: { $in: ['admin', 'staff'] } }).select('id').lean();
      for (const adm of adminUsers) {
        await createInternalNotification({
          userId: adm.id,
          title: `Có đơn hàng mới #${created.id}`,
          message: `Khách hàng ${created.customerInfo?.fullName || 'Khách vãng lai'} vừa đặt đơn hàng #${created.id} (${Number(created.totalAmount || 0).toLocaleString('vi-VN')}đ). Vui lòng kiểm tra và xác nhận đơn.`,
          type: 'order',
          link: '/admin',
          metadata: { orderId: created.id, totalAmount: created.totalAmount, forAdmin: true }
        });
      }
    } catch (e) {
      // Bỏ qua lỗi thông báo để không gián đoạn kết quả trả về của đơn hàng
    }

    return res.status(201).json({ message: 'Tạo đơn hàng thành công trên MongoDB', data: created });
  } catch (err) {
    return next(err);
  }
};

// PUT /api/orders/:id/status (Cập nhật trạng thái và thông tin vận chuyển/đánh giá đơn hàng)
exports.updateOrderStatus = async (req, res, next) => {
  try {
    const existingOrder = await Order.findOne({ id: req.params.id }).lean();
    if (!existingOrder) {
      return res.status(404).json({ message: 'Không tìm thấy đơn hàng' });
    }

    const isAdminOrStaff = req.user && (req.user.role === 'admin' || req.user.role === 'staff');
    if (req.user && !isAdminOrStaff) {
      if (!isOrderOwner(existingOrder, req.user)) {
        return res.status(403).json({ message: 'Bạn không có quyền cập nhật đơn hàng của người khác' });
      }
      if (req.body.status !== undefined && req.body.status !== existingOrder.status) {
        // Khách hàng được phép:
        // 1. Hủy đơn khi đơn hàng đang ở trạng thái Chờ xác nhận hoặc Đang xử lý
        // 2. Xác nhận đã nhận hàng (Hoàn tất) khi đơn hàng đang ở trạng thái Chờ giao hàng hoặc Đang giao
        const isCancelling = req.body.status === 'Đã hủy' && (
          existingOrder.status === 'Chờ xác nhận' || existingOrder.status === 'Đang xử lý'
        );
        const isConfirmingReceived = req.body.status === 'Hoàn tất' && (
          existingOrder.status === 'Chờ giao hàng' || existingOrder.status === 'Đang giao'
        );
        if (!isCancelling && !isConfirmingReceived) {
          return res.status(403).json({
            message: 'Khách hàng chỉ được phép hủy đơn khi đơn ở trạng thái Chờ xác nhận, hoặc xác nhận đã nhận hàng khi đang giao hàng'
          });
        }
      }
    }

    const updateData = {
      updatedAt: new Date()
    };
    if (req.body.status !== undefined) {
      // Kiểm tra quy tắc tiến trình đơn hàng 1 chiều: Không được chuyển lùi về trạng thái trước đó
      const validTransitions = {
        'Chờ xác nhận': ['Chờ xác nhận', 'Chờ lấy hàng', 'Đã hủy'],
        'Đang xử lý': ['Đang xử lý', 'Chờ lấy hàng', 'Đã hủy'],
        'Chờ lấy hàng': ['Chờ lấy hàng', 'Chờ giao hàng'],
        'Chờ giao hàng': ['Chờ giao hàng', 'Hoàn tất', 'Đã giao'],
        'Đang giao': ['Đang giao', 'Hoàn tất', 'Đã giao'],
        'Hoàn tất': ['Hoàn tất', 'Đã giao'],
        'Đã giao': ['Đã giao', 'Hoàn tất'],
        'Đã hủy': ['Đã hủy']
      };
      if (req.body.status !== existingOrder.status) {
        const allowed = validTransitions[existingOrder.status] || [];
        if (!allowed.includes(req.body.status)) {
          return res.status(400).json({
            message: `Không thể chuyển lùi trạng thái từ "${existingOrder.status}" về "${req.body.status}". Quy trình đơn hàng chỉ được phép chuyển tiến bước tiếp theo hoặc hủy đơn.`
          });
        }
      }
      updateData.status = req.body.status;
    }
    if (req.body.paymentMethod !== undefined) updateData.paymentMethod = String(req.body.paymentMethod);
    if (req.body.isPaid !== undefined) updateData.isPaid = Boolean(req.body.isPaid);
    // Không cho phép chỉnh thời gian hẹn lấy hàng / giao hàng về quá khứ
    const nowToleranceMs = Date.now() - 2 * 60 * 1000;
    if (req.body.pickupTime !== undefined && req.body.pickupTime !== null) {
      const pTime = new Date(req.body.pickupTime);
      const isPickupChanged = !existingOrder.pickupTime || new Date(existingOrder.pickupTime).getTime() !== pTime.getTime();
      if (isNaN(pTime.getTime()) || (isPickupChanged && pTime.getTime() < nowToleranceMs)) {
        return res.status(400).json({ message: 'Thời gian shipper lấy hàng không được nằm trong quá khứ.' });
      }
      updateData.pickupTime = req.body.pickupTime;
    }
    if (req.body.deliveryTime !== undefined && req.body.deliveryTime !== null) {
      const dTime = new Date(req.body.deliveryTime);
      const isDeliveryChanged = !existingOrder.deliveryTime || new Date(existingOrder.deliveryTime).getTime() !== dTime.getTime();
      if (isNaN(dTime.getTime()) || (isDeliveryChanged && dTime.getTime() < nowToleranceMs)) {
        return res.status(400).json({ message: 'Thời gian giao hàng dự kiến không được nằm trong quá khứ.' });
      }
      updateData.deliveryTime = req.body.deliveryTime;
    }
    if (req.body.shippingCarrier !== undefined) updateData.shippingCarrier = req.body.shippingCarrier;
    if (req.body.isReviewed !== undefined) updateData.isReviewed = req.body.isReviewed;
    if (req.body.reviewRating !== undefined) updateData.reviewRating = req.body.reviewRating;
    if (req.body.reviewComment !== undefined) updateData.reviewComment = req.body.reviewComment;
    if (req.body.reviewedAt !== undefined) updateData.reviewedAt = req.body.reviewedAt;
    if (req.body.reviewImage !== undefined) updateData.reviewImage = req.body.reviewImage;
    if (req.body.receivedAt !== undefined) updateData.receivedAt = req.body.receivedAt;

    const updated = await Order.findOneAndUpdate(
      { id: req.params.id },
      { $set: updateData },
      { new: true }
    );

    // Nếu đơn hàng bị hủy, hoàn lại lượt sử dụng cho mã giảm giá và hoàn trả số lượng tồn kho kèm mở lại trạng thái Còn hàng trong MongoDB
    if (req.body.status === 'Đã hủy' && existingOrder.status !== 'Đã hủy') {
      if (existingOrder.couponCode) {
        await Coupon.findOneAndUpdate(
          { code: existingOrder.couponCode, usedCount: { $gt: 0 } },
          { $inc: { usedCount: -1 } }
        );
      }
      if (Array.isArray(existingOrder.items) && existingOrder.items.length > 0) {
        for (const it of existingOrder.items) {
          const prodId = it.product?.id;
          const qty = Number(it.quantity) || 1;
          if (prodId && qty > 0) {
            const restoredProd = await Product.findOneAndUpdate(
              { id: prodId },
              { $inc: { stockQuantity: qty } },
              { new: true }
            );
            // Tự động bật lại inStock = true khi số lượng kho sau khi hoàn > 0
            if (restoredProd && restoredProd.stockQuantity > 0 && !restoredProd.inStock) {
              await Product.updateOne(
                { id: prodId },
                { $set: { inStock: true } }
              );
            }
          }
        }
      }
    }

    // Tự động gửi thông báo cập nhật tiến độ đơn hàng chuẩn hóa cho khách hàng
    if (req.body.status && req.body.status !== existingOrder.status) {
      try {
        const newStatus = req.body.status;
        let notifTitle = `Cập nhật tiến độ đơn hàng #${existingOrder.id}`;
        let notifMsg = `Đơn hàng #${existingOrder.id} của bạn đã được chuyển sang trạng thái: "${newStatus}".`;

        // Tùy biến thông điệp chi tiết, chuyên nghiệp theo từng mốc trạng thái
        if (newStatus === 'Chờ lấy hàng') {
          notifTitle = `Đơn hàng #${existingOrder.id} đã được xác nhận`;
          notifMsg = `Shop đã xác nhận đơn hàng #${existingOrder.id}. Sách đang được đóng gói cẩn thận để bàn giao cho đơn vị vận chuyển.`;
        } else if (newStatus === 'Chờ giao hàng' || newStatus === 'Đang giao') {
          const carrier = req.body.shippingCarrier || existingOrder.shippingCarrier || 'Giao Hàng Nhanh (GHN)';
          notifTitle = `Đơn hàng #${existingOrder.id} đang trên đường giao`;
          notifMsg = `Kiện hàng #${existingOrder.id} đã bàn giao cho ${carrier} và đang trên đường giao đến bạn. Vui lòng để ý điện thoại nhé!`;
        } else if (newStatus === 'Hoàn tất') {
          notifTitle = `Đơn hàng #${existingOrder.id} đã giao thành công`;
          notifMsg = `Kiện hàng #${existingOrder.id} đã giao thành công! Cảm ơn bạn đã mua sắm tại BookStore. Hãy để lại đánh giá để nhận thêm ưu đãi nhé.`;
        } else if (newStatus === 'Đã hủy') {
          notifTitle = `Đơn hàng #${existingOrder.id} đã bị hủy`;
          notifMsg = `Đơn hàng #${existingOrder.id} đã được hủy thành công.${existingOrder.couponCode ? ` Mã giảm giá "${existingOrder.couponCode}" đã được hoàn trả lại cho bạn.` : ''}`;
        }

        createInternalNotification({
          userId: existingOrder.userId || null,
          title: notifTitle,
          message: notifMsg,
          type: 'order',
          link: '/orders',
          metadata: { orderId: existingOrder.id, newStatus, oldStatus: existingOrder.status }
        });
      } catch (e) {
        // Bỏ qua lỗi thông báo để đảm bảo API phản hồi ổn định
      }
    }

    return res.json({ message: 'Cập nhật trạng thái đơn thành công trên MongoDB', data: updated });
  } catch (err) {
    return next(err);
  }
};

// DELETE /api/orders/:id (Xóa đơn hàng)
exports.deleteOrder = async (req, res, next) => {
  try {
    const deleted = await Order.findOneAndDelete({ id: req.params.id });
    if (!deleted) {
      return res.status(404).json({ message: 'Không tìm thấy đơn hàng cần xóa' });
    }

    // Nếu đơn hàng bị xóa chưa hủy và chưa hoàn tất, hoàn trả lại số lượng tồn kho kèm bật lại Còn hàng
    if (
      deleted.status !== 'Đã hủy' &&
      deleted.status !== 'Hoàn tất' &&
      deleted.status !== 'Đã giao' &&
      Array.isArray(deleted.items) &&
      deleted.items.length > 0
    ) {
      for (const it of deleted.items) {
        const prodId = it.product?.id;
        const qty = Number(it.quantity) || 1;
        if (prodId && qty > 0) {
          const restoredProd = await Product.findOneAndUpdate(
            { id: prodId },
            { $inc: { stockQuantity: qty } },
            { new: true }
          );
          if (restoredProd && restoredProd.stockQuantity > 0 && !restoredProd.inStock) {
            await Product.updateOne({ id: prodId }, { $set: { inStock: true } });
          }
        }
      }
    }

    // Nếu đơn hàng bị xóa có sử dụng mã giảm giá, hoàn lại lượt sử dụng cho mã giảm giá trong MongoDB
    if (deleted.couponCode) {
      await Coupon.findOneAndUpdate(
        { code: deleted.couponCode, usedCount: { $gt: 0 } },
        { $inc: { usedCount: -1 } }
      );
    }

    // Xóa toàn bộ OrderItems liên quan trong bảng riêng order_items
    await OrderItem.deleteMany({ orderId: req.params.id });

    return res.json({ message: 'Xóa đơn hàng và chi tiết đơn hàng thành công trên MongoDB' });
  } catch (err) {
    return next(err);
  }
};
