const express = require('express');
const productController = require('../controllers/productController');
const {
  authMiddleware,
  requireAdmin,
  requireStaff
} = require('../middlewares/authMiddleware');
const { asyncHandler } = require('../middlewares/errorMiddleware');

const router = express.Router();

router.use(authMiddleware);

router.get('/', requireStaff, asyncHandler(productController.getAllReviews));
// Cho phép cả Admin và người viết đánh giá chỉnh sửa (phân quyền chi tiết trong updateReview controller)
router.put('/:id', asyncHandler(productController.updateReview));
router.put('/:id/reply', requireStaff, asyncHandler(productController.replyToReview));
router.put('/:id/moderation', requireStaff, asyncHandler(productController.updateReviewModeration));
// Cho phép cả Admin và người dùng xóa đánh giá (phân quyền chi tiết trong deleteReview controller)
router.delete('/:id', asyncHandler(productController.deleteReview));

module.exports = router;
