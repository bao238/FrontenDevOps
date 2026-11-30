/**
 * Tiện ích xử lý biểu thức chính quy (Regex Helper)
 * Hàm escape các ký tự đặc biệt trong Regex để tránh lỗi cú pháp MongoDB và nguy cơ ReDoS
 */
function escapeRegex(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
}

module.exports = {
  escapeRegex
};
