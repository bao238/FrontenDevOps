const express = require('express');
const productController = require('../controllers/productController');
const {
  authMiddleware,
  optionalAuth,
  requireAdmin,
  requireStaff
} = require('../middlewares/authMiddleware');
const { asyncHandler } = require('../middlewares/errorMiddleware');

const router = express.Router();

// Public storefront endpoints
router.get('/', asyncHandler(productController.getProducts));
// Endpoint lay danh sach Tac gia va Nha xuat ban thuc te tu MongoDB (dat truoc /:id)
router.get('/meta/filters', asyncHandler(productController.getFilterOptions));
router.get('/:id', asyncHandler(productController.getProductById));
router.get('/:id/reviews', asyncHandler(productController.getProductReviews));

// Khách hàng hoặc độc giả gửi đánh giá
router.post('/:id/reviews', optionalAuth, asyncHandler(productController.addProductReview));
// Xóa hoặc chỉnh sửa đánh giá của sản phẩm (Admin thao tác tất cả, tác giả thao tác đánh giá của mình)
router.put('/:id/reviews/:reviewId', authMiddleware, asyncHandler(productController.updateReview));
router.delete('/:id/reviews/:reviewId', authMiddleware, asyncHandler(productController.deleteReview));

// Admin / Staff quản lý kho sách
router.post('/', authMiddleware, requireStaff, asyncHandler(productController.createProduct));
router.put('/:id', authMiddleware, requireStaff, asyncHandler(productController.updateProduct));
router.delete('/:id', authMiddleware, requireAdmin, asyncHandler(productController.deleteProduct));

module.exports = router;
