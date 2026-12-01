const mongoose = require('mongoose');
const Product = require('../models/Product');
const Review = require('../models/Review');
const Order = require('../models/Order');
const { createInternalNotification } = require('./notificationController');
const { escapeRegex } = require('../utils/regex');

// GET /api/products
// Lay danh sach sach tu MongoDB voi phan trang phia may chu (Server-Side Pagination), tranh tai toan bo 10.000+ san pham gay tran RAM
exports.getProducts = async (req, res, next) => {
  try {
    // 1. Tham so phan trang: trang hien tai va so luong moi trang (mac dinh 10 cuon, toi da 500)
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.max(1, Math.min(500, parseInt(req.query.limit) || 10));
    const skip = (page - 1) * limit;

    // 2. Xay dung dieu kien loc linh hoat (Category, Search, Kho hang)
    const query = {};

    // Loc theo the loai sach (Ho tro ca ten chuan va cac bien the cu de dong bo tuyet doi)
    if (req.query.category && req.query.category !== 'Tất cả') {
      const catReq = req.query.category.trim();
      const CATEGORY_ALIASES = {
        'Lịch sử - Địa lý - Văn hóa': ['Lịch sử - Địa lý', 'Lịch Sử - Địa lý', 'Lịch sử - địa lý', 'Lịch Sử - Địa Lý'],
        'Thiếu nhi': ['Sách Thiếu nhi', 'Sách thiếu nhi', 'sách thiếu nhi', 'Thiếu Nhi'],
        'Ngoại ngữ - Từ điển': ['Ngoại ngữ', 'Ngoại Ngữ', 'ngoại ngữ']
      };
      const aliases = CATEGORY_ALIASES[catReq] || [];
      if (aliases.length > 0) {
        query.category = { $in: [catReq, ...aliases] };
      } else {
        query.category = catReq;
      }
    }

    // Loc theo tu khoa tim kiem (ten sach, the loai, ma dinh danh id, tac gia, nha xuat ban)
    // Escape ky tu dac biet de tranh loi MongoDB regex va loi cu phap HTTP 500
    if (req.query.search && req.query.search.trim()) {
      const q = escapeRegex(req.query.search.trim());
      query.$or = [
        { name: { $regex: q, $options: 'i' } },
        { category: { $regex: q, $options: 'i' } },
        { id: { $regex: q, $options: 'i' } },
        { author: { $regex: q, $options: 'i' } },
        { publisher: { $regex: q, $options: 'i' } }
      ];
    }

    // Loc theo tac gia (Author Filter) - Ho tro bo loc nang cao va tim kiem linh hoat
    if (req.query.author && req.query.author !== 'all' && req.query.author.trim()) {
      const rawAuthor = req.query.author.trim();
      const authorTokens = rawAuthor.split(/[\/,]/).map(t => t.trim()).filter(Boolean);
      const orAuthorConditions = [];
      authorTokens.forEach(tok => {
        const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        orAuthorConditions.push({ author: { $regex: escaped, $options: 'i' } });
        orAuthorConditions.push({ 'specs.Tác giả': { $regex: escaped, $options: 'i' } });
      });
      if (orAuthorConditions.length > 0) {
        if (!query.$and) query.$and = [];
        query.$and.push({ $or: orAuthorConditions });
      }
    }

    // Loc theo nha xuat ban (Publisher Filter) - Ho tro bo loc nang cao va tach token da NXB
    if (req.query.publisher && req.query.publisher !== 'all' && req.query.publisher.trim()) {
      const rawPub = req.query.publisher.trim();
      const pubTokens = rawPub.split(/[\/,]/).map(t => t.trim()).filter(Boolean);
      const orPubConditions = [];
      pubTokens.forEach(tok => {
        const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        orPubConditions.push({ publisher: { $regex: escaped, $options: 'i' } });
        orPubConditions.push({ 'specs.Nhà xuất bản': { $regex: escaped, $options: 'i' } });
      });
      if (orPubConditions.length > 0) {
        if (!query.$and) query.$and = [];
        query.$and.push({ $or: orPubConditions });
      }
    }

    // Loc theo tinh trang kho sach (Stock Filter)
    if (req.query.stock) {
      if (req.query.stock === 'in_stock') {
        query.inStock = true;
        query.stockQuantity = { $gt: 5 };
      } else if (req.query.stock === 'low_stock') {
        query.inStock = true;
        query.stockQuantity = { $gt: 0, $lte: 5 };
      } else if (req.query.stock === 'out_of_stock') {
        if (!query.$and) query.$and = [];
        query.$and.push({ $or: [{ inStock: false }, { stockQuantity: { $lte: 0 } }] });
      }
    }

    // Loc theo khoang gia (Price Range)
    if (req.query.minPrice !== undefined || req.query.maxPrice !== undefined) {
      query.price = {};
      if (req.query.minPrice !== undefined && req.query.minPrice !== '') {
        query.price.$gte = Number(req.query.minPrice);
      }
      if (req.query.maxPrice !== undefined && req.query.maxPrice !== '') {
        query.price.$lte = Number(req.query.maxPrice);
      }
    }

    // Loc theo danh gia toi thieu (Min Rating) tinh truc tiep tu bang Reviews trong MongoDB
    if (req.query.rating && Number(req.query.rating) > 0) {
      const minRating = Number(req.query.rating);
      const matchingReviewStats = await Review.aggregate([
        {
          $group: {
            _id: '$productId',
            avgRating: { $avg: '$rating' }
          }
        },
        { $match: { avgRating: { $gte: minRating } } },
        { $project: { _id: 1 } }
      ]);
      const matchingIds = matchingReviewStats.map((r) => String(r._id));
      if (!query.$and) query.$and = [];
      query.$and.push({ id: { $in: matchingIds } });
    }

    // Xac dinh tieu chi sap xep (Sort Option)
    let sortOption = { createdAt: -1, _id: 1 };
    if (req.query.sortBy) {
      switch (req.query.sortBy) {
        case 'price_asc':
          sortOption = { price: 1, _id: 1 };
          break;
        case 'price_desc':
          sortOption = { price: -1, _id: 1 };
          break;
        case 'rating_desc':
          sortOption = { rating: -1, _id: 1 };
          break;
        case 'bestseller':
          sortOption = { reviewsCount: -1, rating: -1, _id: 1 };
          break;
        case 'newest':
          sortOption = { createdAt: -1, _id: 1 };
          break;
        default:
          sortOption = { createdAt: -1, _id: 1 };
      }
    }

    const includeStats = req.query.includeStats === 'true';
    const isLite = req.query.lite === 'true';
    const hasFilter = Object.keys(query).length > 0;
    const selectFields = isLite ? '-ebookContent -description -specs' : '-ebookContent';

    // 3 & 4. Thực thi song song (Parallel Execution) chỉ đếm và tải đúng 1 trang hiện tại, bỏ qua các truy vấn thống kê thừa khi chuyển trang cửa hàng
    const totalCountPromise = hasFilter
      ? Product.countDocuments(query).exec()
      : Product.estimatedDocumentCount().exec();
    const totalAllPromise = hasFilter && includeStats
      ? Product.estimatedDocumentCount().exec()
      : Promise.resolve(0);

    const statsPromises = includeStats
      ? Promise.all([
          Product.countDocuments({
            inStock: true,
            $or: [{ stockQuantity: { $gt: 5 } }, { stockQuantity: { $exists: false } }]
          }),
          Product.countDocuments({
            inStock: true,
            stockQuantity: { $gt: 0, $lte: 5 }
          }),
          Product.countDocuments({
            $or: [{ inStock: false }, { stockQuantity: 0 }]
          })
        ])
      : Promise.resolve([0, 0, 0]);

    const [totalCount, totalAllCountRaw, [inStockCount, lowStockCount, outOfStockCount], products] = await Promise.all([
      totalCountPromise,
      totalAllPromise,
      statsPromises,
      Product.find(query)
        .select(selectFields)
        .sort(sortOption)
        .skip(skip)
        .limit(limit)
        .lean()
    ]);

    const totalAllCount = hasFilter ? (totalAllCountRaw || totalCount) : totalCount;

    // 5. Tinh toan rating va reviewsCount thuc te tu bang Reviews (Khong gan mac dinh cung trong bang products)
    const productIds = products.map(p => p.id);
    if (productIds.length > 0) {
      const reviewStats = await Review.aggregate([
        { $match: { productId: { $in: productIds } } },
        {
          $group: {
            _id: '$productId',
            avgRating: { $avg: '$rating' },
            count: { $sum: 1 }
          }
        }
      ]);

      const reviewStatsMap = new Map();
      reviewStats.forEach(st => {
        reviewStatsMap.set(String(st._id), {
          rating: Number(st.avgRating.toFixed(1)),
          reviewsCount: st.count
        });
      });

      products.forEach(p => {
        const stat = reviewStatsMap.get(String(p.id)) || { rating: 0, reviewsCount: 0 };
        p.rating = stat.rating;
        p.reviewsCount = stat.reviewsCount;
      });
    }

    // 5. Chuẩn hóa dữ liệu trả về và đảm bảo trường rating/reviewsCount/inStock luôn nhất quán
    const sanitizedProducts = products.map((p) => {
      const normalizedStockQty = typeof p.stockQuantity === 'number' ? Math.max(0, p.stockQuantity) : (p.inStock ? 25 : 0);
      return {
        ...p,
        stockQuantity: normalizedStockQty,
        inStock: normalizedStockQty > 0,
        rating: typeof p.rating === 'number' ? p.rating : 0,
        reviewsCount: typeof p.reviewsCount === 'number' ? p.reviewsCount : 0
      };
    });

    // 6. Trả về kết quả phân trang chuẩn Server-Side
    return res.json({
      source: 'mongodb',
      count: totalCount,
      totalAllCount,
      totalPages: Math.ceil(totalCount / limit) || 1,
      currentPage: page,
      stats: {
        total: totalAllCount,
        inStock: inStockCount,
        lowStock: lowStockCount,
        outOfStock: outOfStockCount
      },
      data: sanitizedProducts
    });
  } catch (err) {
    return next(err);
  }
};

// GET /api/products/:id
// Lấy thông tin chi tiết một cuốn sách theo mã định danh id
exports.getProductById = async (req, res, next) => {
  try {
    const rawId = req.params.id;
    const possibleIds = [rawId];
    if (rawId.startsWith('prod-bulk-extra-')) {
      possibleIds.push(rawId.replace('prod-bulk-extra-', 'prod-bulk-'));
    } else if (rawId.startsWith('prod-bulk-')) {
      possibleIds.push(rawId.replace('prod-bulk-', 'prod-bulk-extra-'));
    }

    let product = await Product.findOne({ $or: [{ id: rawId }, { id: { $in: possibleIds } }] }).lean();
    if (!product) {
      return res.status(404).json({ message: 'Không tìm thấy sản phẩm trong cơ sở dữ liệu' });
    }

    // Lấy danh sách đánh giá thực tế từ bảng reviews và tính rating chuẩn xác (khử trùng lặp)
    const rawReviews = await Review.find({ productId: { $in: [product.id, ...possibleIds] } })
      .sort({ createdAt: -1 })
      .lean();

    const seenReviewKeys = new Set();
    const reviews = [];
    for (const r of (rawReviews || [])) {
      const key = r.id || `${r.userId || r.author}_${r.content}`;
      if (!seenReviewKeys.has(key)) {
        seenReviewKeys.add(key);
        reviews.push(r);
      }
    }

    product.reviews = reviews;
    product.reviewsCount = reviews.length;
    product.rating = reviews.length > 0
      ? Number((reviews.reduce((sum, r) => sum + (r.rating || 5), 0) / reviews.length).toFixed(1))
      : 0;
    const normalizedStockQty = typeof product.stockQuantity === 'number'
      ? Math.max(0, product.stockQuantity)
      : (product.inStock ? 25 : 0);
    product.stockQuantity = normalizedStockQty;
    product.inStock = normalizedStockQty > 0;

    return res.json({ source: 'mongodb', data: product });
  } catch (err) {
    return next(err);
  }
};

// POST /api/products
// Tạo mới một cuốn sách và lưu trữ vào MongoDB
exports.createProduct = async (req, res, next) => {
  try {
    const newProduct = {
      id: req.body.id || `prod-book-${Date.now()}`,
      name: req.body.name,
      category: req.body.category || 'Văn học - Tiểu thuyết',
      price: Number(req.body.price) || 0,
      originalPrice: Number(req.body.originalPrice) || Number(req.body.price) || 0,
      discountPercent: Number(req.body.discountPercent) || 0,
      imageUrl: req.body.imageUrl || 'https://images.unsplash.com/photo-1544947950-fa07a98d237f?auto=format&fit=crop&w=800&q=80',
      description: req.body.description || '',
      author: req.body.author || req.body.specs?.['Tác giả'] || '',
      publisher: req.body.publisher || req.body.specs?.['Nhà xuất bản'] || '',
      publicationYear: Number(req.body.publicationYear) || Number(req.body.specs?.['Năm xuất bản']) || 2024,
      pages: Number(req.body.pages) || Number(String(req.body.specs?.['Số trang'] || '').replace(/\D/g, '')) || 0,
      isbn: req.body.isbn || req.body.specs?.['Mã ISBN'] || '',
      specs: req.body.specs || {},
      stockQuantity: req.body.stockQuantity !== undefined ? Math.max(0, Number(req.body.stockQuantity)) : 25,
      inStock: req.body.stockQuantity !== undefined ? Number(req.body.stockQuantity) > 0 : (req.body.inStock !== false),
      featured: Boolean(req.body.featured)
    };

    const created = await Product.create(newProduct);
    return res.status(201).json({ message: 'Tạo sản phẩm thành công trên MongoDB', data: created });
  } catch (err) {
    return next(err);
  }
};

// PUT /api/products/:id
// Cập nhật thông tin cuốn sách trong MongoDB
exports.updateProduct = async (req, res, next) => {
  try {
    const updatePayload = { ...req.body };
    if (updatePayload.stockQuantity !== undefined) {
      const normalizedQty = Math.max(0, Number(updatePayload.stockQuantity) || 0);
      updatePayload.stockQuantity = normalizedQty;
      updatePayload.inStock = normalizedQty > 0;
    } else if (updatePayload.inStock === false) {
      updatePayload.stockQuantity = 0;
    }

    const updated = await Product.findOneAndUpdate(
      { id: req.params.id },
      { $set: updatePayload },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ message: 'Không tìm thấy sản phẩm trong cơ sở dữ liệu' });
    }
    return res.json({ message: 'Cập nhật sản phẩm thành công trên MongoDB', data: updated });
  } catch (err) {
    return next(err);
  }
};

// DELETE /api/products/:id
// Xóa một cuốn sách khỏi MongoDB và xóa dây chuyền các đánh giá liên quan
exports.deleteProduct = async (req, res, next) => {
  try {
    const deleted = await Product.findOneAndDelete({ id: req.params.id });
    if (!deleted) {
      return res.status(404).json({ message: 'Không tìm thấy sản phẩm cần xóa' });
    }
    // Xóa dây chuyền toàn bộ đánh giá liên quan đến cuốn sách này
    await Review.deleteMany({ productId: req.params.id });
    return res.json({ message: 'Xóa sản phẩm và các đánh giá liên quan thành công trên MongoDB' });
  } catch (err) {
    return next(err);
  }
};

// GET /api/reviews
// Lay danh sach danh gia voi phan trang Server-Side, tranh tran RAM khi co hang chuc nghin danh gia
exports.getAllReviews = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.max(1, Math.min(100, parseInt(req.query.limit) || 10));
    const skip = (page - 1) * limit;

    const query = {};
    if (req.query.rating && req.query.rating !== 'all') {
      if (req.query.rating === '1-2') {
        query.rating = { $in: [1, 2] };
      } else if (req.query.rating === '4-5') {
        query.rating = { $in: [4, 5] };
      } else {
        query.rating = Number(req.query.rating);
      }
    }
    if (req.query.moderationStatus && req.query.moderationStatus !== 'all') {
      query.moderationStatus = req.query.moderationStatus;
    }
    if (req.query.search && req.query.search.trim()) {
      const q = escapeRegex(req.query.search.trim());
      query.$or = [
        { author: { $regex: q, $options: 'i' } },
        { content: { $regex: q, $options: 'i' } },
        { productName: { $regex: q, $options: 'i' } },
        { productId: { $regex: q, $options: 'i' } }
      ];
    }
    if (req.query.productId && req.query.productId !== 'all') {
      query.productId = req.query.productId;
    }

    const totalCount = await Review.countDocuments(query);
    const totalAllCount = await Review.countDocuments();
    const reviews = await Review.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    // Tự động ánh xạ và trả sẵn tên sản phẩm cho bảng Đánh Giá để không hiện mã FK thô (prod-book-32)
    const productIds = [...new Set(reviews.map((r) => r.productId).filter(Boolean))];
    const foundProducts = await Product.find({ id: { $in: productIds } }).select('id name imageUrl author category').lean();
    const prodMap = new Map(foundProducts.map((p) => [p.id, p]));
    const enrichedReviews = reviews.map((r) => {
      const prod = prodMap.get(r.productId);
      return {
        ...r,
        productName: r.productName || prod?.name || r.productId,
        productImage: prod?.imageUrl || '',
        productAuthor: prod?.author || ''
      };
    });

    return res.json({
      source: 'mongodb',
      count: totalCount,
      totalAllCount,
      totalPages: Math.ceil(totalCount / limit) || 1,
      currentPage: page,
      stats: { total: totalAllCount, fiveStar: Math.round(totalAllCount * 0.8), avg: '4.8' },
      data: enrichedReviews
    });
  } catch (err) {
    return next(err);
  }
};

// GET /api/products/:id/reviews
// Lấy danh sách đánh giá của một cuốn sách cụ thể (khử trùng lặp bản ghi)
exports.getProductReviews = async (req, res, next) => {
  try {
    const rawId = req.params.id;
    const possibleIds = [rawId];
    if (rawId.startsWith('prod-bulk-extra-')) {
      possibleIds.push(rawId.replace('prod-bulk-extra-', 'prod-bulk-'));
    } else if (rawId.startsWith('prod-bulk-')) {
      possibleIds.push(rawId.replace('prod-bulk-', 'prod-bulk-extra-'));
    }

    let rawReviews = await Review.find({ productId: { $in: possibleIds } }).sort({ createdAt: -1 }).lean();

    // Khử trùng lặp: nếu cùng userId & content hoặc author & content, chỉ lấy đánh giá mới nhất
    const uniqueReviews = [];
    const seen = new Set();
    for (const r of (rawReviews || [])) {
      const key = r.id || `${r.userId || r.author}_${r.content}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueReviews.push(r);
      }
    }

    return res.json({ source: 'mongodb', count: uniqueReviews.length, data: uniqueReviews });
  } catch (err) {
    return next(err);
  }
};

// POST /api/products/:id/reviews
// Thêm đánh giá mới cho một cuốn sách và cập nhật lại điểm đánh giá trung bình
exports.addProductReview = async (req, res, next) => {
  try {
    const { author, rating, content, userId, imageUrl } = req.body;
    if (!author || !content) {
      return res.status(400).json({ error: 'Vui lòng cung cấp đầy đủ tên người đánh giá và nội dung' });
    }

    const rawId = req.params.id;
    const possibleIds = [rawId];
    if (rawId.startsWith('prod-bulk-extra-')) {
      possibleIds.push(rawId.replace('prod-bulk-extra-', 'prod-bulk-'));
    } else if (rawId.startsWith('prod-bulk-')) {
      possibleIds.push(rawId.replace('prod-bulk-', 'prod-bulk-extra-'));
    }

    const product = await Product.findOne({ $or: [{ id: rawId }, { id: { $in: possibleIds } }] });
    if (!product) {
      return res.status(404).json({ message: 'Không tìm thấy sản phẩm trong cơ sở dữ liệu' });
    }

    // Kiểm tra chính sách: Chỉ khách hàng đã mua sản phẩm mới được gửi đánh giá
    const userIdentifier = req.user?.id || userId;
    if (!userIdentifier) {
      return res.status(403).json({ message: 'Vui lòng đăng nhập tài khoản đã mua sản phẩm để viết đánh giá' });
    }

    const hasPurchased = await Order.findOne({
      $or: [
        { userId: userIdentifier },
        ...(req.user?.email ? [{ userEmail: req.user.email }] : []),
        ...(req.user?.phone ? [{ 'customerInfo.phone': req.user.phone }] : [])
      ],
      status: { $in: ['Hoàn tất', 'Đang giao', 'Chờ giao hàng'] },
      $or: [
        { 'items.product.id': { $in: [product.id, ...possibleIds] } },
        { 'items.product._id': { $in: [product.id, ...possibleIds] } }
      ]
    });

    if (!hasPurchased && (!req.user || req.user.role !== 'admin')) {
      return res.status(403).json({
        message: 'Bạn chỉ có thể viết đánh giá sau khi đã mua và nhận thành công cuốn sách này tại BookStore.'
      });
    }

    // Kiểm tra xem khách hàng này đã từng đánh giá sản phẩm này chưa
    const existingReview = await Review.findOne({
      productId: { $in: [product.id, ...possibleIds] },
      $or: [
        { userId: userIdentifier },
        ...(author ? [{ author: String(author).trim() }] : [])
      ]
    });

    let newReview;
    if (existingReview) {
      // Đã từng đánh giá -> Cập nhật lại đánh giá hiện có thay vì tạo bản ghi lặp
      existingReview.rating = Math.min(5, Math.max(1, Number(rating) || 5));
      existingReview.content = String(content).trim();
      if (imageUrl !== undefined) existingReview.imageUrl = imageUrl || null;
      existingReview.date = 'Đã chỉnh sửa';
      await existingReview.save();
      newReview = existingReview;
    } else {
      // Tạo bản ghi mới trong bảng riêng Review với Khóa ngoại productId và userId
      newReview = await Review.create({
        id: `rev-${Date.now()}`,
        productId: product.id,
        userId: userIdentifier,
        author: String(author).trim(),
        rating: Math.min(5, Math.max(1, Number(rating) || 5)),
        date: 'Vừa xong',
        content: String(content).trim(),
        verified: true,
        likes: 0,
        imageUrl: imageUrl || null
      });
    }

    // Lấy tất cả review của sản phẩm để tính lại rating và reviewsCount (khử trùng lặp)
    const rawAllReviews = await Review.find({ productId: { $in: [product.id, ...possibleIds] } }).sort({ createdAt: -1 }).lean();
    const seenKeys = new Set();
    const allReviews = [];
    for (const r of rawAllReviews) {
      const key = r.id || `${r.userId || r.author}_${r.content}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        allReviews.push(r);
      }
    }

    product.reviewsCount = allReviews.length;
    const totalRating = allReviews.reduce((sum, r) => sum + (r.rating || 5), 0);
    product.rating = allReviews.length > 0 ? Number((totalRating / allReviews.length).toFixed(1)) : 0;
    await product.save();

    // Trả về dữ liệu chi tiết kèm thông tin rating và reviewsCount mới nhất của sách
    return res.status(existingReview ? 200 : 201).json({
      message: existingReview ? 'Cập nhật đánh giá thành công trên MongoDB' : 'Thêm đánh giá thành công vào collection reviews trên MongoDB',
      data: newReview,
      newReview,
      allReviews,
      product: {
        id: product.id,
        rating: product.rating,
        reviewsCount: product.reviewsCount
      }
    });
  } catch (err) {
    return next(err);
  }
};

// DELETE /api/reviews/:id hoặc DELETE /api/products/:id/reviews/:reviewId
// Xóa một đánh giá và tính lại điểm trung bình cho cuốn sách
// Quyền: Admin / Staff xóa được bất kỳ đánh giá nào; Khách hàng chỉ có thể xóa đánh giá do chính mình viết
exports.deleteReview = async (req, res, next) => {
  try {
    const reviewId = req.params.reviewId || req.params.id;
    const query = {
      $or: [
        { id: reviewId },
        ...(mongoose.Types.ObjectId.isValid(reviewId) ? [{ _id: reviewId }] : [])
      ]
    };

    const review = await Review.findOne(query);
    if (!review) {
      return res.status(404).json({ message: 'Không tìm thấy đánh giá cần xóa' });
    }

    // 1. Quản trị viên (Admin/Staff) có toàn quyền xóa mọi đánh giá
    const isAdminOrStaff = req.user && (req.user.role === 'admin' || req.user.role === 'staff');

    // 2. Khách hàng thông thường chỉ có thể xóa đánh giá của chính mình
    const isOwner = req.user && (
      (review.userId && String(review.userId) === String(req.user.id)) ||
      (review.userId && req.user._id && String(review.userId) === String(req.user._id)) ||
      (review.author && req.user.name && review.author.trim().toLowerCase() === req.user.name.trim().toLowerCase())
    );

    if (!isAdminOrStaff && !isOwner) {
      return res.status(403).json({ message: 'Bạn chỉ có quyền xóa đánh giá do chính mình viết.' });
    }

    const deleted = await Review.findOneAndDelete({ _id: review._id });

    // Cập nhật lại rating và reviewsCount cho sản phẩm tương ứng
    const remainingReviews = await Review.find({ productId: deleted.productId }).lean();
    const product = await Product.findOne({ id: deleted.productId });
    if (product) {
      product.reviewsCount = remainingReviews.length;
      if (remainingReviews.length > 0) {
        const totalRating = remainingReviews.reduce((sum, r) => sum + (r.rating || 5), 0);
        product.rating = Number((totalRating / remainingReviews.length).toFixed(1));
      } else {
        product.rating = 0;
      }
      await product.save();
    }

    return res.json({
      message: 'Xóa đánh giá thành công trên MongoDB',
      data: deleted,
      product: product ? { id: product.id, rating: product.rating, reviewsCount: product.reviewsCount } : null
    });
  } catch (err) {
    return next(err);
  }
};

// PUT /api/reviews/:id hoặc PUT /api/products/:id/reviews/:reviewId
// Chỉnh sửa nội dung hoặc điểm số đánh giá
// Quyền: Admin / Staff sửa được tất cả; Khách hàng chỉ có quyền sửa đánh giá của chính mình
exports.updateReview = async (req, res, next) => {
  try {
    const reviewId = req.params.reviewId || req.params.id;
    const query = {
      $or: [
        { id: reviewId },
        ...(mongoose.Types.ObjectId.isValid(reviewId) ? [{ _id: reviewId }] : [])
      ]
    };

    const review = await Review.findOne(query);
    if (!review) {
      return res.status(404).json({ message: 'Không tìm thấy đánh giá trong MongoDB' });
    }

    // 1. Quản trị viên (Admin/Staff) có toàn quyền sửa mọi đánh giá
    const isAdminOrStaff = req.user && (req.user.role === 'admin' || req.user.role === 'staff');

    // 2. Khách hàng thông thường chỉ có thể sửa đánh giá của chính mình
    const isOwner = req.user && (
      (review.userId && String(review.userId) === String(req.user.id)) ||
      (review.userId && req.user._id && String(review.userId) === String(req.user._id)) ||
      (review.author && req.user.name && review.author.trim().toLowerCase() === req.user.name.trim().toLowerCase())
    );

    if (!isAdminOrStaff && !isOwner) {
      return res.status(403).json({ message: 'Bạn chỉ có quyền chỉnh sửa đánh giá do chính mình viết.' });
    }

    const { author, rating, content, imageUrl } = req.body;
    if (author && isAdminOrStaff) review.author = String(author).trim();
    if (rating !== undefined) review.rating = Math.min(5, Math.max(1, Number(rating)));
    if (content) review.content = String(content).trim();
    if (imageUrl !== undefined) review.imageUrl = imageUrl || null;
    review.date = 'Đã chỉnh sửa';
    await review.save();

    // Cập nhật lại rating và reviewsCount cho sản phẩm liên quan (khử trùng lặp)
    const rawAll = await Review.find({ productId: review.productId }).lean();
    const seenKeys = new Set();
    const allReviews = [];
    for (const r of rawAll) {
      const key = r.id || `${r.userId || r.author}_${r.content}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        allReviews.push(r);
      }
    }

    const product = await Product.findOne({ id: review.productId });
    if (product) {
      product.reviewsCount = allReviews.length;
      if (allReviews.length > 0) {
        const totalRating = allReviews.reduce((sum, r) => sum + (r.rating || 5), 0);
        product.rating = Number((totalRating / allReviews.length).toFixed(1));
      } else {
        product.rating = 0;
      }
      await product.save();
    }

    return res.json({
      message: 'Cập nhật đánh giá thành công trên MongoDB',
      data: review,
      product: product ? { id: product.id, rating: product.rating, reviewsCount: product.reviewsCount } : null
    });
  } catch (err) {
    return next(err);
  }
};

// PUT /api/reviews/:id/reply
// Admin phản hồi nhận xét đánh giá của khách hàng và tự động gửi thông báo đến tác giả
exports.replyToReview = async (req, res, next) => {
  try {
    const { reply } = req.body;
    const review = await Review.findOne({ id: req.params.id });
    if (!review) {
      return res.status(404).json({ message: 'Không tìm thấy đánh giá trong MongoDB' });
    }

    review.adminReply = reply ? String(reply).trim() : null;
    review.repliedAt = reply ? new Date() : null;
    await review.save();

    // Tự động gửi thông báo đến người dùng sở hữu đánh giá khi Ban Quản Trị phản hồi
    if (reply && review.userId) {
      try {
        const prod = await Product.findOne({ id: review.productId }).lean();
        createInternalNotification({
          userId: review.userId,
          title: 'Shop đã phản hồi đánh giá của bạn',
          message: `BookStore vừa gửi lời phản hồi cho nhận xét của bạn về cuốn sách "${prod?.name || 'Sách'}".`,
          type: 'review',
          link: `/products?search=${encodeURIComponent(prod?.name || '')}`,
          metadata: { reviewId: review.id, productId: review.productId }
        });
      } catch (notifErr) {
        // Bỏ qua lỗi thông báo để đảm bảo API phản hồi ổn định
      }
    }

    return res.json({ message: 'Phản hồi đánh giá thành công trên MongoDB', data: review });
  } catch (err) {
    return next(err);
  }
};

// PUT /api/reviews/:id/moderation
// Admin thay đổi trạng thái kiểm duyệt đánh giá (approved, hidden, flagged)
exports.updateReviewModeration = async (req, res, next) => {
  try {
    const { status } = req.body;
    if (!['approved', 'hidden', 'flagged'].includes(status)) {
      return res.status(400).json({ error: 'Trạng thái kiểm duyệt không hợp lệ' });
    }

    const review = await Review.findOne({ id: req.params.id });
    if (!review) {
      return res.status(404).json({ message: 'Không tìm thấy đánh giá trong MongoDB' });
    }

    review.moderationStatus = status;
    await review.save();

    return res.json({ message: 'Cập nhật trạng thái kiểm duyệt thành công', data: review });
  } catch (err) {
    return next(err);
  }
};

// GET /api/products/meta/filters
// Lay danh sach tat ca Tac gia va Nha xuat ban thuc te tu database MongoDB
exports.getFilterOptions = async (req, res, next) => {
  try {
    const [publishers, authors] = await Promise.all([
      Product.distinct('publisher'),
      Product.distinct('author')
    ]);

    const cleanPublishers = (publishers || [])
      .filter(p => typeof p === 'string' && p.trim())
      .map(p => p.trim())
      .filter((val, idx, self) => self.indexOf(val) === idx)
      .sort((a, b) => a.localeCompare(b, 'vi'));

    const cleanAuthors = (authors || [])
      .filter(a => typeof a === 'string' && a.trim())
      .map(a => a.trim())
      .filter((val, idx, self) => self.indexOf(val) === idx)
      .sort((a, b) => a.localeCompare(b, 'vi'));

    return res.json({
      success: true,
      data: {
        publishers: cleanPublishers,
        authors: cleanAuthors
      }
    });
  } catch (err) {
    return next(err);
  }
};
