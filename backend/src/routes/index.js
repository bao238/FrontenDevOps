const express = require('express');
const { isDbConnected } = require('../config/db');
const { requireDbConnection } = require('../middlewares/dbMiddleware');
const { authMiddleware, requireStaff } = require('../middlewares/authMiddleware');
const { asyncHandler } = require('../middlewares/errorMiddleware');
const { sseHandler, emitRealtimeEvent } = require('../utils/realtime');
const orderController = require('../controllers/orderController');

const productRoutes = require('./productRoutes');
const reviewRoutes = require('./reviewRoutes');
const orderRoutes = require('./orderRoutes');
const authRoutes = require('./authRoutes');
const userRoutes = require('./userRoutes');
const couponRoutes = require('./couponRoutes');
const categoryRoutes = require('./categoryRoutes');
const analyticsRoutes = require('./analyticsRoutes');
const notificationRoutes = require('./notificationRoutes');

const router = express.Router();

// 1. Healthcheck Endpoint cơ bản (Phục vụ Docker Healthcheck & CI/CD Pipeline)
router.get('/health', (req, res) => {
  const dbStatus = isDbConnected() ? 'connected (MongoDB)' : 'disconnected';
  res.json({
    status: 'healthy',
    service: 'bookstore-backend',
    database: dbStatus,
    timestamp: new Date().toISOString(),
    uptime: `${Math.floor(process.uptime())}s`
  });
});

// 1b. Kênh Server-Sent Events (SSE) đồng bộ tức thì 0ms giữa Admin và User
router.get('/events', sseHandler);

// Kiểm tra kết nối MongoDB tập trung cho các endpoint nghiệp vụ
router.use(requireDbConnection);

// Phát sự kiện đồng bộ thời gian thực tự động sau mỗi thao tác ghi/sửa/xóa thành công
router.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    res.on('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        const url = req.originalUrl || '';
        if (url.includes('/orders')) {
          emitRealtimeEvent('orders_updated');
          emitRealtimeEvent('products_updated');
          emitRealtimeEvent('coupons_updated');
          emitRealtimeEvent('notifications_updated');
        } else if (url.includes('/reviews') || (url.includes('/products') && url.includes('/review'))) {
          emitRealtimeEvent('reviews_updated');
          emitRealtimeEvent('products_updated');
          emitRealtimeEvent('notifications_updated');
        } else if (url.includes('/products')) {
          emitRealtimeEvent('products_updated');
          emitRealtimeEvent('categories_updated');
        } else if (url.includes('/categories')) {
          emitRealtimeEvent('categories_updated');
          emitRealtimeEvent('products_updated');
        } else if (url.includes('/coupons') && !url.includes('/coupons/apply')) {
          emitRealtimeEvent('coupons_updated');
        } else if (url.includes('/notifications')) {
          emitRealtimeEvent('notifications_updated');
        } else if (url.includes('/users') || url.includes('/auth/register') || url.includes('/auth/me')) {
          emitRealtimeEvent('users_updated');
        }
      }
    });
  }
  next();
});

// 2. Product & Review Routes
router.use('/products', productRoutes);
router.use('/reviews', reviewRoutes);

// 3. Order & OrderItem Routes
router.use('/orders', orderRoutes);
router.get('/order-items', authMiddleware, requireStaff, asyncHandler(orderController.getAllOrderItems));

// 4. Auth & User Routes
router.use('/auth', authRoutes);
router.use('/users', userRoutes);

// 5. Coupon & Voucher Routes
router.use('/coupons', couponRoutes);

// 6. Category Routes
router.use('/categories', categoryRoutes);

// 7. Analytics & Financial Dashboard Route
router.use('/analytics', analyticsRoutes);

// 8. Notification Routes (Hệ thống thông báo)
router.use('/notifications', notificationRoutes);

module.exports = router;
