import React, { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { CATEGORIES, Product, INITIAL_BOOKS, normalizeCategoryName } from "./data/products";
import { UserAccount, DEFAULT_AVATAR } from "./data/users";
import { api, getAuthToken, setAuthTokens, clearAuthTokens } from "./services/api";
import { useRealtimeEvent } from "./services/realtime";
import { applyRatingBalancing, calculateAverageRating } from "./utils/ratingBalancer";

// Ánh xạ icon/emoji trực quan cho 11 thể loại sách mở rộng
const CATEGORY_ICONS: Record<string, string> = {
  "Tất cả": "📚",
  "Văn học - Tiểu thuyết": "📖",
  "Kinh tế - Kinh doanh": "📈",
  "Kỹ năng sống": "✨",
  "Tâm lý học": "🧠",
  "Công nghệ - Lập trình": "💻",
  "Khoa học - Triết học": "🔬",
  "Lịch sử - Địa lý - Văn hóa": "🏛️",
  "Thiếu nhi": "🎈",
  "Manga - Comic": "⚡",
  "Ngoại ngữ - Từ điển": "🌐",
  "Y học - Sức khỏe": "🌿"
};
import {
  Search,
  ShoppingCart,
  Bell,
  Trash2,
  Plus,
  Minus,
  Star,
  ShieldCheck,
  Truck,
  RotateCcw,
  Headphones,
  X,
  ArrowRight,
  Sparkles,
  ShoppingBag,
  CreditCard,
  CheckCircle2,
  Flame,
  Tag,
  SlidersHorizontal,
  User,
  LogIn,
  UserPlus,
  LogOut,
  Package,
  Mail,
  Phone,
  Lock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  MapPin,
  Send,
  Award,
  Check,
  Building,
  Clock,
  AlertCircle,
  Heart,
  QrCode,
  Menu,
  BookOpen,
  Bookmark,
  Filter,
  DollarSign,
  Wallet,
  Printer,
  Newspaper,
  Key,
  ExternalLink
} from "lucide-react";

import type { PaymentMethodChoice } from "./components/PaymentMethodSwitchModal";
import type { OrderTabKey } from "./components/MyOrdersPage";
import { NotificationDropdown } from "./components/NotificationDropdown";
import { NotificationItem } from "./types/notification";
import { SearchableSelect } from "./components/SearchableSelect";

// URL ảnh bìa sách dự phòng toàn cục
export const DEFAULT_BOOK_COVER = "https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?auto=format&fit=crop&w=600&q=80";

// Tối ưu hóa hiệu năng: Tách gói bundle với React.lazy() cho các trang & modal nặng
const AdminPanel = React.lazy(() => import("./components/AdminPanel"));
const ProductDetailPage = React.lazy(() => import("./components/ProductDetailPage"));
const CartPage = React.lazy(() => import("./components/CartPage"));
const MyOrdersPage = React.lazy(() => import("./components/MyOrdersPage"));
const ProfilePage = React.lazy(() => import("./components/ProfilePage"));
const NotificationsPage = React.lazy(() =>
  import("./components/NotificationsPage").then((m) => ({ default: m.NotificationsPage }))
);
const PaymentQRModal = React.lazy(() => import("./components/PaymentQRModal"));
const PaymentSimulatorModal = React.lazy(() => import("./components/PaymentSimulatorModal"));
const PaymentMethodSwitchModal = React.lazy(() => import("./components/PaymentMethodSwitchModal"));
const InvoiceModal = React.lazy(() => import("./components/InvoiceModal"));

// Loading spinner fallback cho React.Suspense
const SuspenseFallback: React.FC = () => (
  <div className="flex items-center justify-center min-h-[350px] w-full py-12">
    <div className="flex flex-col items-center gap-3 text-slate-500">
      <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
      <span className="text-xs font-semibold">Đang tải nội dung...</span>
    </div>
  </div>
);

interface CartItem {
  product: Product;
  quantity: number;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  phone: string;
  address?: string;
  avatarUrl?: string;
  memberSince: string;
  role?: string;
}

export type OrderStatus =
  | "Chờ xác nhận"
  | "Chờ lấy hàng"
  | "Chờ giao hàng"
  | "Hoàn tất"
  | "Đã hủy"
  | "Đang xử lý"
  | "Đang giao";

export interface OrderRecord {
  id: string;
  date: string;
  items: CartItem[];
  totalAmount: number;
  paymentMethod: string;
  status: OrderStatus;
  customerInfo: {
    fullName: string;
    phone: string;
    address: string;
    note?: string;
  };
  // Tài khoản sở hữu đơn hàng (để cô lập dữ liệu theo tài khoản)
  userId?: string;
  userEmail?: string;
  // Trạng thái đã thanh toán hay chưa (Chỉ khi đã thanh toán mới được xem/in hóa đơn)
  isPaid?: boolean;
  // Thời gian hẹn shipper đến lấy hàng (chuỗi ISO)
  pickupTime?: string;
  // Thời gian dự kiến giao hàng tới tay khách (chuỗi ISO)
  deliveryTime?: string;
  // Đơn vị vận chuyển được chọn
  shippingCarrier?: string;
  // Trạng thái đánh giá
  isReviewed?: boolean;
  reviewRating?: number;
  reviewComment?: string;
  reviewImage?: string;
  // Đánh giá riêng cho từng cuốn sách khác nhau trong cùng một đơn hàng
  itemReviews?: Record<string, { rating: number; comment: string; imageUrl?: string }>;
  reviewedAt?: string;
  couponCode?: string;
  discountAmount?: number;
  total?: number;
  // Thời gian khách hàng xác nhận đã nhận hàng
  receivedAt?: string;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<
    "products" | "about" | "contact" | "terms" | "privacy" | "admin" | "cart" | "orders" | "profile" | "notifications" | "not_found"
  >("products");
  const [products, setProducts] = useState<Product[]>(() => applyRatingBalancing(INITIAL_BOOKS));

  // Điểm sao trung bình toàn hệ thống được cân bằng chuẩn xác 4.9/5
  const siteAverageRating = useMemo(() => calculateAverageRating(products), [products]);
  const [selectedCategory, setSelectedCategory] = useState<string>("Tất cả");
  // Danh mục thể loại sách động tải trực tiếp từ MongoDB API (/api/categories)
  const [dynamicCategories, setDynamicCategories] = useState<string[]>(CATEGORIES);
  // Bản đồ số lượng sách theo từng thể loại chuẩn xác từ cơ sở dữ liệu MongoDB
  const [categoryCounts, setCategoryCounts] = useState<Record<string, number>>({});
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortBy, setSortBy] = useState<string>("default");
  const [cart, setCart] = useState<CartItem[]>([]);
  const cartRef = useRef<CartItem[]>(cart);
  cartRef.current = cart;
  // Lưu giỏ hàng theo tài khoản riêng biệt để tránh rò rỉ giữa các tài khoản
  const saveUserCart = (newCart: CartItem[], user: UserProfile | null) => {
    try {
      if (user && user.id) {
        localStorage.setItem("bookstore_cart_" + user.id, JSON.stringify(newCart));
      } else {
        localStorage.setItem("bookstore_cart_guest", JSON.stringify(newCart));
      }
    } catch (err) {
      console.error("Lỗi khi lưu giỏ hàng:", err);
    }
  };

  // Danh sách ID các sản phẩm trong giỏ hàng được tick chọn để mua trước
  const [selectedCartIds, setSelectedCartIds] = useState<string[]>([]);
  const [isCartOpen, setIsCartOpen] = useState<boolean>(false);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [itemsPerPage, setItemsPerPage] = useState<number>(12);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [promoCode, setPromoCode] = useState<string>("");
  const [appliedDiscount, setAppliedDiscount] = useState<number>(0);
  const [appliedCouponCode, setAppliedCouponCode] = useState<string | null>(null);
  const [appliedDiscountAmount, setAppliedDiscountAmount] = useState<number>(0);
  const [appliedCouponMinOrder, setAppliedCouponMinOrder] = useState<number>(0);
  const [appliedCouponType, setAppliedCouponType] = useState<"percent" | "fixed">("percent");
  const [appliedCouponValue, setAppliedCouponValue] = useState<number>(0);
  const [appliedCouponMaxDiscount, setAppliedCouponMaxDiscount] = useState<number | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<"success" | "warning" | "error" | "info">("success");
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Xử lý bật/tắt tick chọn 1 sản phẩm trong giỏ hàng
  const handleToggleCartSelect = (productId: string) => {
    setSelectedCartIds((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId]
    );
  };

  // Xử lý chọn tất cả hoặc bỏ chọn tất cả trong giỏ hàng
  const handleToggleSelectAll = () => {
    if (selectedCartIds.length === cart.length) {
      setSelectedCartIds([]);
    } else {
      setSelectedCartIds(cart.map((item) => item.product.id));
    }
  };

  // Authentication States
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState<boolean>(false);
  const [authTab, setAuthTab] = useState<"login" | "register" | "forgot">("login");
  const [authError, setAuthError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState<boolean>(false);
  // Các state phục vụ luồng Quên mật khẩu & Đặt lại mật khẩu với OTP
  const [forgotEmailOrPhone, setForgotEmailOrPhone] = useState<string>("");
  const [forgotOtp, setForgotOtp] = useState<string>("");
  const [forgotNewPassword, setForgotNewPassword] = useState<string>("");
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState<string>("");
  const [forgotStep, setForgotStep] = useState<1 | 2>(1);
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);
  const [forgotLoading, setForgotLoading] = useState<boolean>(false);
  const [showForgotNewPassword, setShowForgotNewPassword] = useState<boolean>(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState<boolean>(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState<boolean>(false);
  const [isOrdersModalOpen, setIsOrdersModalOpen] = useState<boolean>(false);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  // Tab được chọn trong trang Đơn Hàng (Chờ xác nhận, Chờ lấy hàng, Chờ giao hàng, Đánh giá, all)
  const [ordersTabSelection, setOrdersTabSelection] = useState<OrderTabKey>("all");
  const [isLoadingOrders, setIsLoadingOrders] = useState<boolean>(false);
  const [users, setUsers] = useState<UserAccount[]>([]);

  // Hàm làm mới danh sách đơn hàng từ máy chủ MongoDB và đồng bộ thời gian thực (hỗ trợ cập nhật ngầm không chớp màn hình)
  const refreshOrders = useCallback(async (isSilent = false) => {
    // Chỉ bật trạng thái loading skeleton nếu không phải cập nhật ngầm
    if (!isSilent) {
      setIsLoadingOrders(true);
    }
    try {
      const res = await api.getOrders({ page: 1, limit: 20 });
      if (res && res.source === "mongodb" && Array.isArray(res.data)) {
        setOrders((prev) => {
          const prevSig = prev.map((o) => `${o.id}_${o.status}_${o.isPaid}_${o.receivedAt || ""}`).join("|");
          const newSig = (res.data as OrderRecord[]).map((o) => `${o.id}_${o.status}_${o.isPaid}_${o.receivedAt || ""}`).join("|");
          if (prevSig !== newSig) {
            try {
              localStorage.setItem("bookstore_orders", JSON.stringify(res.data));
            } catch {
              // ignore
            }
            return res.data;
          }
          return prev;
        });
      }
    } catch {
      // ignore
    } finally {
      // Đảm bảo chỉ tắt loading nếu trước đó đã bật
      if (!isSilent) {
        setIsLoadingOrders(false);
      }
    }
  }, []);

  // Wishlist, Order Tracking & Payment QR States
  const [wishlist, setWishlist] = useState<Product[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("bookstore_wishlist") || "[]");
    } catch {
      return [];
    }
  });
  const [isWishlistOpen, setIsWishlistOpen] = useState<boolean>(false);
  const [isPaymentQROpen, setIsPaymentQROpen] = useState<boolean>(false);

  // Trạng thái Cổng thanh toán mô phỏng VNPAY & MoMo Sandbox
  const [isPaymentSimulatorOpen, setIsPaymentSimulatorOpen] = useState<boolean>(false);
  const [simulatorMethod, setSimulatorMethod] = useState<"vnpay" | "momo">("vnpay");

  // Trạng thái Bộ lọc sách nâng cao (Advanced Filters)
  const [isAdvancedFilterOpen, setIsAdvancedFilterOpen] = useState<boolean>(false);
  const [selectedPriceRange, setSelectedPriceRange] = useState<string>("all");
  const [selectedAuthor, setSelectedAuthor] = useState<string>("all");
  const [selectedPublisher, setSelectedPublisher] = useState<string>("all");
  const [selectedMinRating, setSelectedMinRating] = useState<number>(0);
  const [onlyInStock, setOnlyInStock] = useState<boolean>(false);
  // Danh sách Tác giả và NXB thực tế lấy từ cơ sở dữ liệu MongoDB
  const [serverPublishers, setServerPublishers] = useState<string[]>([]);
  const [serverAuthors, setServerAuthors] = useState<string[]>([]);

  // Trạng thái Modal In Hóa Đơn Bán Lẻ
  const [selectedInvoiceOrder, setSelectedInvoiceOrder] = useState<OrderRecord | null>(null);

  // Trạng thái Modal Chuyển đổi phương thức thanh toán
  const [switchMethodOrder, setSwitchMethodOrder] = useState<OrderRecord | null>(null);

  // Trạng thái Quản lý Thông báo (Notifications)
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [isNotificationOpen, setIsNotificationOpen] = useState<boolean>(false);

  // Form states
  const [loginEmail, setLoginEmail] = useState<string>("");
  const [loginPassword, setLoginPassword] = useState<string>("");
  const [regName, setRegName] = useState<string>("");
  const [regEmail, setRegEmail] = useState<string>("");
  const [regPhone, setRegPhone] = useState<string>("");
  const [regPassword, setRegPassword] = useState<string>("");
  const [regConfirmPassword, setRegConfirmPassword] = useState<string>("");

  // Contact Form state
  const [contactForm, setContactForm] = useState({
    name: "",
    email: "",
    phone: "",
    message: ""
  });
  const [contactSubmitted, setContactSubmitted] = useState<boolean>(false);

  // Checkout State
  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);
  const [isSubmittingOrder, setIsSubmittingOrder] = useState<boolean>(false);
  const [orderSuccess, setOrderSuccess] = useState<boolean>(false);
  const [currentOrderId, setCurrentOrderId] = useState<string>("");
  // Lưu số tiền của đơn hàng vừa tạo để hiển thị chính xác trên Modal thanh toán (tránh lỗi 0 đ khi xóa giỏ hàng)
  const [paymentOrderTotal, setPaymentOrderTotal] = useState<number>(0);
  const [customerInfo, setCustomerInfo] = useState({
    fullName: "",
    phone: "",
    address: "",
    paymentMethod: "cod",
    note: "",
  });

  // Admin Authentication States (chỉ giữ phiên khi còn JWT Token hợp lệ)
  const [isAdminLoggedIn, setIsAdminLoggedIn] = useState<boolean>(() => {
    try {
      const hasToken = Boolean(getAuthToken());
      const hasFlag =
        localStorage.getItem("bookstore_admin_session") === "true" ||
        localStorage.getItem("dinhbao_admin_session") === "true";
      return hasToken && hasFlag;
    } catch {
      return false;
    }
  });
  const [adminUsername, setAdminUsername] = useState<string>("");
  const [adminPassword, setAdminPassword] = useState<string>("");
  const [adminShowPassword, setAdminShowPassword] = useState<boolean>(false);
  const [adminLoginError, setAdminLoginError] = useState<string | null>(null);

  // Đồng bộ URL với activeTab & Chi tiết sản phẩm (/admin, /cart, /orders, /profile, /notifications, /about, /contact, /terms, /privacy, /product?id=...)
  useEffect(() => {
    const handleUrlSync = () => {
      const path = window.location.pathname;
      const params = new URLSearchParams(window.location.search);
      const prodId = params.get("id");

      if (path === "/admin" || path.startsWith("/admin")) {
        setActiveTab("admin");
        setSelectedProduct(null);
      } else if (path === "/cart" || path.startsWith("/cart")) {
        setActiveTab("cart");
        setSelectedProduct(null);
      } else if (path === "/orders" || path.startsWith("/orders")) {
        setActiveTab("orders");
        setSelectedProduct(null);
      } else if (path === "/profile" || path.startsWith("/profile")) {
        setActiveTab("profile");
        setSelectedProduct(null);
      } else if (path === "/notifications" || path.startsWith("/notifications")) {
        setActiveTab("notifications");
        setSelectedProduct(null);
      } else if (path === "/about" || path.startsWith("/about")) {
        setActiveTab("about");
        setSelectedProduct(null);
      } else if (path === "/contact" || path.startsWith("/contact")) {
        setActiveTab("contact");
        setSelectedProduct(null);
      } else if (path === "/terms" || path.startsWith("/terms")) {
        setActiveTab("terms");
        setSelectedProduct(null);
      } else if (path === "/privacy" || path.startsWith("/privacy")) {
        setActiveTab("privacy");
        setSelectedProduct(null);
      } else if (path === "/blog" || path.startsWith("/blog")) {
        setActiveTab("products");
        setSelectedProduct(null);
      } else if (prodId || path.startsWith("/product")) {
        setActiveTab("products");
        if (prodId) {
          const found = products.find((p) => p.id === prodId);
          if (found) setSelectedProduct(found);
        }
      } else if (path === "/" || path === "") {
        setActiveTab("products");
        setSelectedProduct(null);
      } else {
        // Đường dẫn không tồn tại: hiển thị trang 404 thân thiện
        setActiveTab("not_found");
        setSelectedProduct(null);
      }
    };

    handleUrlSync();
    window.addEventListener("popstate", handleUrlSync);
    return () => window.removeEventListener("popstate", handleUrlSync);
  }, [products]);

  // Lắng nghe phím Escape toàn cục để đóng các modal và popover đang mở
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsAuthModalOpen(false);
        setIsPaymentQROpen(false);
        setIsPaymentSimulatorOpen(false);
        setSwitchMethodOrder(null);
        setSelectedInvoiceOrder(null);
        setIsNotificationOpen(false);
        setIsUserMenuOpen(false);
        setIsMobileNavOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Đóng chéo và đóng khi click ra ngoài cho popovers thông báo và tài khoản
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest("[data-popover]")) {
        setIsNotificationOpen(false);
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const switchTab = (
    tab: "products" | "about" | "contact" | "terms" | "privacy" | "admin" | "cart" | "orders" | "profile" | "notifications" | "not_found"
  ) => {
    setActiveTab(tab);
    setSelectedProduct(null);
    setIsUserMenuOpen(false);
    setIsMobileNavOpen(false);
    setIsNotificationOpen(false);
    if (tab === "admin") {
      if (window.location.pathname !== "/admin") {
        window.history.pushState({}, "", "/admin");
      }
    } else if (tab === "cart") {
      if (window.location.pathname !== "/cart") {
        window.history.pushState({}, "", "/cart");
      }
      syncCartProductsWithServer();
    } else if (tab === "orders") {
      if (window.location.pathname !== "/orders") {
        window.history.pushState({}, "", "/orders");
      }
      refreshOrders(orders.length > 0);
    } else if (tab === "profile") {
      if (window.location.pathname !== "/profile") {
        window.history.pushState({}, "", "/profile");
      }
    } else if (tab === "notifications") {
      if (window.location.pathname !== "/notifications") {
        window.history.pushState({}, "", "/notifications");
      }
    } else if (tab === "about") {
      if (window.location.pathname !== "/about") {
        window.history.pushState({}, "", "/about");
      }
    } else if (tab === "contact") {
      if (window.location.pathname !== "/contact") {
        window.history.pushState({}, "", "/contact");
      }
    } else if (tab === "terms") {
      if (window.location.pathname !== "/terms") {
        window.history.pushState({}, "", "/terms");
      }
    } else if (tab === "privacy") {
      if (window.location.pathname !== "/privacy") {
        window.history.pushState({}, "", "/privacy");
      }
    } else if (tab === "products") {
      if (window.location.pathname !== "/" || window.location.search) {
        window.history.pushState({}, "", "/");
      }
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSelectProduct = (prod: Product) => {
    setSelectedProduct(prod);
    setActiveTab("products");
    window.history.pushState({}, "", "/product?id=" + prod.id);
    window.scrollTo({ top: 0, behavior: "smooth" });
    // Tự động lấy tồn kho & giá mới nhất từ MongoDB cho chi tiết sách
    api.getProductById(prod.id).then((fresh) => {
      if (fresh) {
        setSelectedProduct((prev) => (prev && prev.id === fresh.id ? fresh : prev));
        setStoreProducts((prev) => prev.map((p) => (p.id === fresh.id ? fresh : p)));
        setProducts((prev) => prev.map((p) => (p.id === fresh.id ? fresh : p)));
      }
    }).catch(() => {});
  };

  const handleBackToProducts = () => {
    setSelectedProduct(null);
    window.history.pushState({}, "", "/");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Xử lý nút Mua Ngay - Yêu cầu đăng nhập trước khi mua và kiểm tra tồn kho
  const handleBuyNow = async (prod: Product, quantity = 1) => {
    if (!currentUser) {
      showToast("Vui lòng đăng nhập tài khoản để tiến hành mua hàng!");
      setAuthTab("login");
      setIsAuthModalOpen(true);
      return;
    }
    const added = await addToCart(prod, quantity);
    if (added) {
      switchTab("cart");
    }
  };

  // Mở modal thanh toán chỉ khi người dùng đã đăng nhập tài khoản và số lượng tồn kho thực tế từ MongoDB hợp lệ
  const handleOpenCheckout = async () => {
    if (!currentUser) {
      showToast("Vui lòng đăng nhập tài khoản để tiến hành đặt hàng và thanh toán!");
      setAuthTab("login");
      setIsAuthModalOpen(true);
      return;
    }

    // Kiểm tra tồn kho thực tế mới nhất trực tiếp từ MongoDB trước khi cho mở form thanh toán
    const freshResults = await Promise.all(
      selectedCartItems.map(async (item) => {
        const fresh = await api.getProductById(item.product.id);
        return { item, fresh };
      })
    );

    const freshMap = new Map<string, Product>();
    for (const { item, fresh } of freshResults) {
      if (fresh) freshMap.set(item.product.id, fresh);
    }

    if (freshMap.size > 0) {
      setCart((prev) => {
        const synced = prev.map((ci) => {
          const latest = freshMap.get(ci.product.id);
          return latest ? { ...ci, product: latest } : ci;
        });
        cartRef.current = synced;
        saveUserCart(synced, currentUser);
        return synced;
      });
    }

    for (const item of selectedCartItems) {
      const liveProd = freshMap.get(item.product.id) || getLiveProduct(item.product);
      const maxStock = typeof liveProd.stockQuantity === "number" ? Math.max(0, liveProd.stockQuantity) : (liveProd.inStock ? 25 : 0);
      if (!liveProd.inStock || maxStock <= 0) {
        showToast(`Sản phẩm "${liveProd.name}" hiện đã hết hàng trong kho. Vui lòng bỏ chọn hoặc xóa khỏi giỏ!`);
        return;
      }
      if (item.quantity > maxStock) {
        showToast(`Sản phẩm "${liveProd.name}" trong kho chỉ còn ${maxStock} cuốn. Vui lòng điều chỉnh lại số lượng trước khi đặt hàng!`);
        return;
      }
    }

    // Tự động điền thông tin người dùng từ hồ sơ cá nhân (Auto-fill)
    setCustomerInfo((prev) => ({
      ...prev,
      fullName: prev.fullName || currentUser.name || "",
      phone: prev.phone || currentUser.phone || "",
      address: currentUser.address || prev.address || "",
    }));
    setIsCheckoutOpen(true);
  };

  const handleClearCart = () => {
    setCart([]);
    setSelectedCartIds([]);
    saveUserCart([], currentUser);
    showToast("Đã làm trống giỏ hàng thành công!");
  };

  // Cập nhật thông tin hồ sơ cá nhân độc giả và đồng bộ vào hệ thống
  const handleUpdateProfile = async (updated: Partial<UserProfile>): Promise<{ success: boolean; message?: string }> => {
    if (!currentUser) return { success: false, message: "Vui lòng đăng nhập để thực hiện" };
    const oldId = currentUser.id;
    const oldEmail = currentUser.email;
    const newProf: UserProfile = { ...currentUser, ...updated };

    try {
      // 1. Đồng bộ lên Backend REST API (MongoDB)
      const res = await api.updateUser(oldId, {
        name: newProf.name,
        email: newProf.email,
        phone: newProf.phone,
        address: newProf.address,
        avatarUrl: newProf.avatarUrl,
        oldEmail: oldEmail,
        id: oldId,
      } as any);

      // Cập nhật token mới nếu backend trả về (trường hợp đổi email hoặc định danh)
      if (res && res.token) {
        setAuthTokens(res.token, res.refreshToken);
      }

      // 2. Cập nhật state currentUser và LocalStorage
      setCurrentUser(newProf);
      try {
        localStorage.setItem("bookstore_user", JSON.stringify(newProf));
      } catch (err) {
        console.error("Lỗi khi lưu hồ sơ:", err);
      }

      // 3. Cập nhật danh sách users trong state để AdminPanel thấy ngay và lưu local storage
      setUsers((prevUsers) => {
        const updatedUsers = prevUsers.map((u) => {
          if (
            u.id === oldId ||
            (oldEmail && u.email && u.email.toLowerCase() === oldEmail.toLowerCase())
          ) {
            return {
              ...u,
              name: newProf.name,
              email: newProf.email,
              phone: newProf.phone,
              address: newProf.address || u.address,
              avatarUrl: newProf.avatarUrl || u.avatarUrl,
            };
          }
          return u;
        });
        try {
          localStorage.setItem("bookstore_users", JSON.stringify(updatedUsers));
        } catch (err) {
          console.error("Lỗi khi lưu danh sách users:", err);
        }
        return updatedUsers;
      });

      // 4. Cập nhật thông tin giao hàng customerInfo
      setCustomerInfo((prev) => ({
        ...prev,
        fullName: newProf.name,
        phone: newProf.phone,
        address: newProf.address || prev.address,
      }));

      // 5. Nếu email thay đổi, cập nhật các đơn hàng liên quan
      if (newProf.email !== oldEmail) {
        setOrders((prevOrders) => {
          const updatedOrders = prevOrders.map((ord) => {
            if (ord.userId === oldId || (ord.userEmail && ord.userEmail.toLowerCase() === oldEmail.toLowerCase())) {
              return {
                ...ord,
                userEmail: newProf.email,
                customerInfo: {
                  ...ord.customerInfo,
                  fullName: newProf.name,
                  phone: newProf.phone,
                }
              };
            }
            return ord;
          });
          try {
            localStorage.setItem("bookstore_orders", JSON.stringify(updatedOrders));
          } catch {
            // ignore
          }
          return updatedOrders;
        });
      }

      showToast("Cập nhật thông tin hồ sơ và ảnh đại diện thành công!");
      return { success: true };
    } catch (err: any) {
      console.error("[App] Lỗi đồng bộ updateUser lên MongoDB:", err);
      const errMsg = err?.message || "Không thể đồng bộ hồ sơ lên máy chủ. Vui lòng thử lại!";
      showToast(errMsg);
      return { success: false, message: errMsg };
    }
  };

  // Mua lại toàn bộ sách từ đơn hàng đã đặt (có kiểm tra tồn kho thực tế)
  const handleReorder = async (order: OrderRecord) => {
    if (!currentUser) {
      showToast("Vui lòng đăng nhập tài khoản để đặt lại đơn hàng!");
      setAuthTab("login");
      setIsAuthModalOpen(true);
      return;
    }
    let addedCount = 0;
    for (const item of order.items) {
      const ok = await addToCart(item.product, item.quantity);
      if (ok) addedCount++;
    }
    if (addedCount > 0) {
      showToast(`Đã thêm ${addedCount} sản phẩm còn hàng từ đơn #${order.id} vào giỏ hàng!`);
      switchTab("cart");
    }
  };

  // Load saved user from local storage on mount and verify JWT session
  useEffect(() => {
    const token = getAuthToken();

    try {
      const savedUser = localStorage.getItem("bookstore_user") || localStorage.getItem("dinhbao_user");
      if (savedUser && token) {
        const parsed = JSON.parse(savedUser);
        if (!parsed.avatarUrl) {
          parsed.avatarUrl = DEFAULT_AVATAR;
        }
        setCurrentUser(parsed);
        setCustomerInfo((prev) => ({
          ...prev,
          fullName: parsed.name || "",
          phone: parsed.phone || "",
        }));

        // Khôi phục giỏ hàng của tài khoản đã đăng nhập
        const savedUserCart = localStorage.getItem("bookstore_cart_" + parsed.id);
        if (savedUserCart) {
          try {
            setCart(JSON.parse(savedUserCart));
          } catch {
            setCart([]);
          }
        }

        // Nếu tài khoản không phải là admin/staff thì tắt phiên admin
        if (parsed.role !== "admin" && parsed.role !== "staff") {
          setIsAdminLoggedIn(false);
        }
      } else if (savedUser && !token) {
        // Phiên cũ trước khi bật JWT: dọn sạch để yêu cầu đăng nhập lấy JWT mới
        localStorage.removeItem("bookstore_user");
        localStorage.removeItem("bookstore_admin_session");
        localStorage.removeItem("bookstore_admin_user");
        setIsAdminLoggedIn(false);
      }

      const savedOrders = localStorage.getItem("bookstore_orders") || localStorage.getItem("dinhbao_orders");
      if (savedOrders) {
        setOrders(JSON.parse(savedOrders));
      } else {
        // Khởi tạo 2 đơn hàng mẫu chuẩn theo hình ảnh 1 & 2 của người dùng
        const defaultOrders: OrderRecord[] = [
          {
            id: "ORD-813124",
            date: "2026-11-03",
            items: [
              { product: INITIAL_BOOKS[0], quantity: 1 },
              { product: INITIAL_BOOKS[1] || INITIAL_BOOKS[0], quantity: 1 }
            ],
            totalAmount: 147000,
            paymentMethod: "banking",
            status: "Chờ xác nhận",
            isPaid: false,
            customerInfo: {
              fullName: "Quản Lý BookStore",
              phone: "0905 123 456",
              address: "11 Đặng Thai Mai, TP. Đà Nẵng",
              note: "Giao trong giờ hành chính"
            }
          },
          {
            id: "ORD-2026-002",
            date: "2026-10-20",
            items: [
              { product: INITIAL_BOOKS[2] || INITIAL_BOOKS[0], quantity: 1 }
            ],
            totalAmount: 260000,
            paymentMethod: "Chuyển khoản ngân hàng (QR Code)",
            status: "Chờ giao hàng",
            isPaid: true,
            pickupTime: new Date(Date.now() - 3600000).toISOString(),
            shippingCarrier: "Giao Hàng Nhanh (GHN)",
            customerInfo: {
              fullName: "Lê Thị Thu Thảo",
              phone: "0977 112 233",
              address: "45 Lê Duẩn, TP. Đà Nẵng"
            }
          }
        ];
        setOrders(defaultOrders);
        localStorage.setItem("bookstore_orders", JSON.stringify(defaultOrders));
      }
    } catch {
      // ignore
    }


    // Tự động tải danh sách Tác giả và NXB thực tế từ database MongoDB
    api.getFilterOptions().then((filterRes) => {
      if (filterRes) {
        if (filterRes.publishers && filterRes.publishers.length > 0) {
          setServerPublishers(filterRes.publishers);
        }
        if (filterRes.authors && filterRes.authors.length > 0) {
          setServerAuthors(filterRes.authors);
        }
      }
    });

    // Nếu đã có JWT Token, xác thực lại với /api/auth/me và đồng bộ dữ liệu được phép truy cập
    if (token) {
      api.getMe().then((meUser) => {
        if (!meUser) {
          clearAuthTokens();
          setCurrentUser(null);
          setIsAdminLoggedIn(false);
          localStorage.removeItem("bookstore_user");
          localStorage.removeItem("bookstore_admin_session");
          localStorage.removeItem("bookstore_admin_user");
          return;
        }
        const syncedUser: UserProfile = {
          id: meUser.id,
          name: meUser.name,
          email: meUser.email,
          phone: meUser.phone,
          address: meUser.address || "",
          avatarUrl: meUser.avatarUrl || DEFAULT_AVATAR,
          memberSince: meUser.memberSince || "2024",
          role: meUser.role
        };
        setCurrentUser(syncedUser);
        localStorage.setItem("bookstore_user", JSON.stringify(syncedUser));

        const isStaffOrAdmin = meUser.role === "admin" || meUser.role === "staff";
        setIsAdminLoggedIn(isStaffOrAdmin);
        if (isStaffOrAdmin) {
          localStorage.setItem("bookstore_admin_session", "true");
          localStorage.setItem("bookstore_admin_user", JSON.stringify(meUser));
          api.getUsers({ page: 1, limit: 20 }).then((res) => {
            if (res && res.source === "mongodb" && Array.isArray(res.data)) {
              setUsers(res.data);
            }
          });
        }

        api.getOrders({ page: 1, limit: 20 }).then((res) => {
          if (res && res.source === "mongodb" && Array.isArray(res.data) && res.data.length > 0) {
            setOrders(res.data);
          }
        });
      });
    }
  }, []);

  // Timer tự động kiểm tra thời gian lấy hàng:
  // "tới thời gian lấy hàng rồi thì sẽ tự chuyển sang chờ giao hàng"
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setOrders((prevOrders) => {
        let hasChanges = false;
        const updated = prevOrders.map((ord) => {
          if (ord.status === "Chờ lấy hàng" && ord.pickupTime) {
            const pickupTs = new Date(ord.pickupTime).getTime();
            if (!isNaN(pickupTs) && now >= pickupTs) {
              hasChanges = true;
              api.updateOrderStatus(ord.id, "Chờ giao hàng").catch(console.error);
              return {
                ...ord,
                status: "Chờ giao hàng" as const,
              };
            }
          }
          return ord;
        });

        if (hasChanges) {
          try {
            localStorage.setItem("bookstore_orders", JSON.stringify(updated));
            const channel = new BroadcastChannel("bookstore_orders_sync");
            channel.postMessage({ type: "ORDER_STATUS_UPDATED", orders: updated });
            channel.close();
          } catch {
            // ignore
          }
          return updated;
        }
        return prevOrders;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  // Hệ thống đồng bộ đơn hàng Real-time đa kênh (BroadcastChannel, StorageEvent, Visibility, Focus & Smart Polling)
  // Giúp giao diện khách hàng tự động cập nhật ngay khi Admin thao tác mà không cần bấm F5
  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel("bookstore_orders_sync");
      channel.onmessage = (event) => {
        if (event.data?.type === "ORDER_STATUS_UPDATED" || event.data?.type === "ORDER_CREATED") {
          if (Array.isArray(event.data?.orders)) {
            setOrders(event.data.orders);
            try {
              localStorage.setItem("bookstore_orders", JSON.stringify(event.data.orders));
            } catch {
              // ignore
            }
          } else {
            refreshOrders(true);
          }
        }
      };
    } catch {
      // Trình duyệt không hỗ trợ BroadcastChannel
    }

    // Lắng nghe sự kiện StorageEvent khi có tab khác cập nhật localStorage
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === "bookstore_orders" && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) {
            setOrders(parsed);
          }
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener("storage", handleStorageChange);

    // Tự động làm mới dữ liệu ngầm khi người dùng chuyển qua lại các tab trình duyệt
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        refreshOrders(true);
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);

    // Tự động đồng bộ đơn hàng liên tục 3s/lần ngầm khi đang mở trang
    const syncOrdersInterval = setInterval(() => {
      if (document.visibilityState === "visible") {
        refreshOrders(true);
      }
    }, 3000);

    return () => {
      channel?.close();
      clearInterval(syncOrdersInterval);
      window.removeEventListener("storage", handleStorageChange);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
    };
  }, [refreshOrders]);

  // Format VND currency
  const formatVND = (amount: number) => {
    return new Intl.NumberFormat("vi-VN", {
      style: "currency",
      currency: "VND",
    }).format(amount);
  };

  // Toast notification helper - Tự động phân loại màu sắc & chống chồng chéo timer
  const showToast = useCallback((msg: string, explicitType?: "success" | "warning" | "error" | "info") => {
    let resolvedType: "success" | "warning" | "error" | "info" = explicitType || "success";
    if (!explicitType) {
      const lower = msg.toLowerCase();
      if (
        lower.includes("lỗi") ||
        lower.includes("thất bại") ||
        lower.includes("không thể") ||
        lower.includes("không đủ") ||
        lower.includes("không hợp lệ") ||
        lower.includes("hết hàng") ||
        lower.includes("không tồn tại")
      ) {
        resolvedType = "error";
      } else if (
        lower.includes("vui lòng") ||
        lower.includes("chỉ còn") ||
        lower.includes("tối đa") ||
        lower.includes("chưa đạt") ||
        lower.includes("tạm khóa") ||
        lower.includes("hủy mã")
      ) {
        resolvedType = "warning";
      } else if (lower.includes("thông báo mới") || msg.includes("🔔")) {
        resolvedType = "info";
      }
    }

    setToastType(resolvedType);
    setToastMessage(msg);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 3800);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToastMessage(null);
  }, []);

  const renderToastNotification = () => {
    if (!toastMessage) return null;

    const cleanMessage = toastMessage.replace(/^🔔\s*\[Thông báo mới\]\s*/i, "");
    const styles = {
      success: {
        border: "border-l-emerald-500",
        iconBg: "bg-emerald-50 text-emerald-600",
        titleColor: "text-emerald-700",
        title: "Thành công",
        Icon: CheckCircle2
      },
      error: {
        border: "border-l-red-500",
        iconBg: "bg-red-50 text-red-600",
        titleColor: "text-red-700",
        title: "Không thể thực hiện",
        Icon: AlertCircle
      },
      warning: {
        border: "border-l-amber-500",
        iconBg: "bg-amber-50 text-amber-600",
        titleColor: "text-amber-700",
        title: "Lưu ý",
        Icon: AlertCircle
      },
      info: {
        border: "border-l-blue-500",
        iconBg: "bg-blue-50 text-blue-600",
        titleColor: "text-blue-700",
        title: "Thông báo mới",
        Icon: Bell
      }
    }[toastType];

    const StatusIcon = styles.Icon;

    return (
      <div
        role="status"
        aria-live="polite"
        className={`fixed bottom-5 right-4 sm:right-6 z-[9999] max-w-sm sm:max-w-md w-[calc(100vw-2rem)] sm:w-auto bg-white text-slate-800 border border-slate-200/95 border-l-4 ${styles.border} px-4 py-3 rounded-xl shadow-[0_12px_32px_-8px_rgba(15,23,42,0.18)] flex items-start gap-3 animate-in fade-in slide-in-from-bottom-4 pointer-events-auto`}
      >
        <div className={`w-7 h-7 rounded-full ${styles.iconBg} flex items-center justify-center shrink-0 mt-0.5`}>
          <StatusIcon className="w-4 h-4" />
        </div>
        <div className="flex-1 min-w-0">
          <p className={`text-xs font-bold ${styles.titleColor} leading-tight`}>
            {styles.title}
          </p>
          <p className="text-xs sm:text-sm font-medium text-slate-700 leading-snug mt-0.5 break-words">
            {cleanMessage}
          </p>
        </div>
        <button
          type="button"
          onClick={dismissToast}
          className="p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors shrink-0 cursor-pointer"
          aria-label="Đóng thông báo"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  };

  // Tính toán số lượng thông báo chưa đọc
  const unreadNotificationsCount = useMemo(() => {
    return notifications.filter((n) => !n.isRead).length;
  }, [notifications]);

  // Nạp danh sách thông báo từ API Backend (chỉ tải thông báo cá nhân khi người dùng đã đăng nhập, tránh re-render nếu không đổi)
  const fetchNotifications = async () => {
    // Nếu chưa đăng nhập (khách vãng lai), đặt danh sách thông báo rỗng (0 thông báo)
    if (!currentUser) {
      setNotifications([]);
      return;
    }
    try {
      const res = await api.getNotifications({ limit: 100 });
      if (res && res.success && Array.isArray(res.data)) {
        setNotifications((prev) => {
          const prevSig = prev.map((n) => `${n.id}_${n.isRead}`).join("|");
          const newSig = res.data.map((n) => `${n.id}_${n.isRead}`).join("|");
          return prevSig === newSig ? prev : res.data;
        });
      }
    } catch (err) {
      console.warn("⚠️ Không thể tải danh sách thông báo:", err);
    }
  };

  // Tự động tải thông báo khi khởi động ứng dụng hoặc khi người dùng đăng nhập/đăng xuất
  useEffect(() => {
    fetchNotifications();
  }, [currentUser]);

  // Tự động đồng bộ thông báo & danh mục ngầm giữa Admin và User (không cần F5)
  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (currentUser) {
        fetchNotifications();
      }
      fetchCategories();
    }, 4000);
    return () => clearInterval(interval);
  }, [currentUser]);

  // Đồng bộ Real-time thông báo đa tab và cùng tab không cần tải lại trang
  useEffect(() => {
    // 1. Kênh BroadcastChannel giữa các tab trình duyệt
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel("bookstore_notifications_sync");
      channel.onmessage = (event) => {
        const { type, data } = event.data || {};
        fetchNotifications();
        if (type === "NOTIFICATION_CREATED" && data) {
          showToast(`🔔 [Thông báo mới] ${data.title}: ${data.message}`);
        }
      };
    } catch {
      // Trình duyệt không hỗ trợ BroadcastChannel
    }

    // 2. Lắng nghe CustomEvent trong cùng cửa sổ / tab hiện tại
    const handleLocalNotificationSync = (event: Event) => {
      const customEvent = event as CustomEvent;
      const { type, data } = customEvent.detail || {};
      fetchNotifications();
      if (type === "NOTIFICATION_CREATED" && data) {
        showToast(`🔔 [Thông báo mới] ${data.title}: ${data.message}`);
      }
    };
    window.addEventListener("bookstore_notifications_sync", handleLocalNotificationSync);

    return () => {
      if (channel) {
        channel.close();
      }
      window.removeEventListener("bookstore_notifications_sync", handleLocalNotificationSync);
    };
  }, [currentUser]);

  // Tự động nạp danh mục thể loại sách động kèm số lượng sách từ MongoDB API (/api/categories)
  const fetchCategories = useCallback(async () => {
    try {
      const cats = await api.getCategories();
      if (Array.isArray(cats) && cats.length > 0) {
        const activeCats = cats.filter((c) => c.isActive !== false);
        const activeNames = activeCats
          .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0))
          .map((c) => c.name);

        // Tạo bảng tra cứu số lượng sách theo từng thể loại chuẩn xác từ MongoDB
        const countsMap: Record<string, number> = {};
        let totalMongoBooks = 0;
        activeCats.forEach((c) => {
          const count = typeof c.bookCount === "number" ? c.bookCount : 0;
          countsMap[c.name] = count;
          totalMongoBooks += count;
        });
        countsMap["Tất cả"] = totalMongoBooks;
        setCategoryCounts(countsMap);

        if (activeNames.length > 0) {
          setDynamicCategories(["Tất cả", ...activeNames]);
        }
      }
    } catch (err) {
      console.warn("⚠️ Không thể nạp danh mục thể loại sách động:", err);
    }
  }, []);

  useEffect(() => {
    fetchCategories();
  }, [fetchCategories]);

  // Lắng nghe tín hiệu đồng bộ thể loại sách qua BroadcastChannel và CustomEvent
  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel("bookstore_categories_sync");
      channel.onmessage = () => {
        fetchCategories();
      };
    } catch {
      // ignore
    }

    const handleLocalCatSync = () => {
      fetchCategories();
    };
    window.addEventListener("bookstore_categories_sync", handleLocalCatSync);

    return () => {
      if (channel) channel.close();
      window.removeEventListener("bookstore_categories_sync", handleLocalCatSync);
    };
  }, [fetchCategories]);

  // Lắng nghe tín hiệu đồng bộ đánh giá và cập nhật số sao tổng tức thì không cần F5
  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel("bookstore_reviews_sync");
      channel.onmessage = (event) => {
        if (event.data?.type === "REVIEW_UPDATED" && event.data?.productId) {
          const { productId, rating, reviewsCount } = event.data;
          // Xóa bộ nhớ đệm phân trang cửa hàng
          storePageCacheRef.current.clear();
          if (typeof rating === "number") {
            setProducts((prev) =>
              prev.map((p) =>
                p.id === productId ? { ...p, rating, reviewsCount: reviewsCount ?? p.reviewsCount } : p
              )
            );
            setStoreProducts((prev) =>
              prev.map((p) =>
                p.id === productId ? { ...p, rating, reviewsCount: reviewsCount ?? p.reviewsCount } : p
              )
            );
          } else {
            // Nạp lại ngầm dữ liệu nếu không có thông số trực tiếp
            fetchStoreProducts(currentPage, itemsPerPage);
          }
        }
      };
    } catch {
      // ignore
    }

    return () => {
      if (channel) channel.close();
    };
  }, [currentPage, itemsPerPage]);

  // Thao tác đánh dấu 1 thông báo cụ thể là đã đọc
  const handleMarkNotificationAsRead = async (id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
    );
    await api.markNotificationAsRead(id);
  };

  // Thao tác đánh dấu toàn bộ thông báo là đã đọc
  const handleMarkAllNotificationsAsRead = async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    await api.markAllNotificationsAsRead();
    showToast("Đã đánh dấu tất cả thông báo là đã đọc!");
  };

  // Thao tác xóa thông báo
  const handleDeleteNotification = async (id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
    await api.deleteNotification(id);
    showToast("Đã xóa thông báo thành công!");
  };

  // Thao tác xóa toàn bộ thông báo
  const handleDeleteAllNotifications = async () => {
    setNotifications([]);
    await api.deleteAllNotifications();
    showToast("Đã xóa toàn bộ thông báo thành công!");
  };

  // Hàm dùng chung đồng bộ phiên người dùng sau khi xác thực JWT thành công từ Backend
  const applyLoggedInUser = (apiUser: any) => {
    const loggedUser: UserProfile = {
      id: apiUser.id,
      name: apiUser.name,
      email: apiUser.email,
      phone: apiUser.phone || "",
      address: apiUser.address || "",
      avatarUrl: apiUser.avatarUrl || DEFAULT_AVATAR,
      memberSince: apiUser.memberSince || "Tháng " + (new Date().getMonth() + 1) + "/" + new Date().getFullYear(),
      role: apiUser.role || "customer",
    };

    setCurrentUser(loggedUser);
    try {
      localStorage.setItem("bookstore_user", JSON.stringify(loggedUser));
    } catch {}

    setCustomerInfo((prev) => ({
      ...prev,
      fullName: loggedUser.name,
      phone: loggedUser.phone,
      address: loggedUser.address || prev.address,
    }));

    // Khôi phục giỏ hàng riêng theo tài khoản
    const userSavedCart = localStorage.getItem("bookstore_cart_" + loggedUser.id);
    if (userSavedCart) {
      try {
        setCart(JSON.parse(userSavedCart));
      } catch {
        setCart([]);
      }
    } else {
      setCart([]);
    }
    setSelectedCartIds([]);

    const isStaffOrAdmin = loggedUser.role === "admin" || loggedUser.role === "staff";
    setIsAdminLoggedIn(isStaffOrAdmin);
    try {
      if (isStaffOrAdmin) {
        localStorage.setItem("bookstore_admin_session", "true");
        localStorage.setItem("bookstore_admin_user", JSON.stringify(apiUser));
      } else {
        localStorage.removeItem("bookstore_admin_session");
        localStorage.removeItem("bookstore_admin_user");
      }
    } catch {}

    // Đồng bộ đơn hàng và danh sách người dùng (nếu là admin/staff) bằng JWT mới nhận
    api.getOrders({ page: 1, limit: 20 }).then((res) => {
      if (res && res.source === "mongodb" && Array.isArray(res.data)) {
        setOrders(res.data);
      }
    });
    if (isStaffOrAdmin) {
      api.getUsers({ page: 1, limit: 20 }).then((res) => {
        if (res && res.source === "mongodb" && Array.isArray(res.data)) {
          setUsers(res.data);
        }
      });
    }

    return loggedUser;
  };

  // Hàm dọn sạch toàn bộ phiên đăng nhập & JWT khi đăng xuất
  const clearAuthSessionState = () => {
    clearAuthTokens();
    setCurrentUser(null);
    setIsAdminLoggedIn(false);
    setUsers([]);
    setCart([]);
    setSelectedCartIds([]);
    setCustomerInfo({
      fullName: "",
      phone: "",
      address: "",
      paymentMethod: "cod",
      note: "",
    });
    setIsCheckoutOpen(false);
    try {
      localStorage.removeItem("bookstore_user");
      localStorage.removeItem("bookstore_users");
      localStorage.removeItem("bookstore_admin_session");
      localStorage.removeItem("bookstore_admin_user");
      localStorage.removeItem("dinhbao_user");
      localStorage.removeItem("dinhbao_admin_session");
      localStorage.removeItem("dinhbao_admin_user");
      localStorage.removeItem("bookstore_cart_guest");
    } catch (err) {
      console.error("Lỗi khi dọn dẹp local storage lúc đăng xuất:", err);
    }
  };

  // Handle Login - Xác thực thật qua Backend REST API & JWT
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    if (!loginEmail.trim() || !loginPassword.trim()) {
      const err = "Vui lòng nhập đầy đủ Email hoặc Số điện thoại và Mật khẩu!";
      setAuthError(err);
      showToast(err);
      return;
    }

    try {
      const res = await api.login(loginEmail.trim(), loginPassword.trim());
      const loggedUser = applyLoggedInUser(res.user);
      setIsAuthModalOpen(false);
      setLoginPassword("");
      setAuthError(null);

      if (loggedUser.role === "admin" || loggedUser.role === "staff") {
        switchTab("admin");
        showToast(
          `Đăng nhập quyền Quản trị (${loggedUser.role === "admin" ? "Admin" : "Nhân viên"}) thành công! Chuyển hướng sang Trang Admin...`
        );
      } else {
        showToast(`Chào mừng bạn trở lại, ${loggedUser.name}!`);
      }
    } catch (err: any) {
      const msg = err?.message || "Email hoặc mật khẩu không chính xác! Vui lòng kiểm tra lại.";
      setAuthError(msg);
      showToast(msg);
    }
  };

  // Handle Register - Đăng ký tài khoản mới qua Backend API (/api/auth/register)
  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!regName || !regEmail || !regPhone || !regPassword) {
      const err = "Vui lòng điền đầy đủ các thông tin đăng ký!";
      setAuthError(err);
      showToast(err);
      return;
    }
    if (regPassword !== regConfirmPassword) {
      const err = "Mật khẩu xác nhận không trùng khớp!";
      setAuthError(err);
      showToast(err);
      return;
    }

    try {
      const res = await api.register({
        name: regName.trim(),
        email: regEmail.trim(),
        phone: regPhone.trim(),
        password: regPassword
      });

      const newUser = applyLoggedInUser(res.user);
      setIsAuthModalOpen(false);
      showToast(`Đăng ký tài khoản thành công! Xin chào ${newUser.name}`);
      setRegPassword("");
      setRegConfirmPassword("");
    } catch (err: any) {
      const msg = err?.message || "Không thể đăng ký tài khoản. Vui lòng thử lại.";
      setAuthError(msg);
      showToast(msg);
    }
  };

  // Xử lý bước 1: Gửi yêu cầu cấp mã xác thực OTP khôi phục mật khẩu
  const handleRequestForgotOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotEmailOrPhone.trim()) {
      setAuthError("Vui lòng nhập Email hoặc Số điện thoại đã đăng ký!");
      return;
    }
    setForgotLoading(true);
    setAuthError(null);
    try {
      const res = await api.forgotPassword(forgotEmailOrPhone.trim());
      setForgotStep(2);
      setForgotMessage(res.message || "Mã OTP đã được tạo thành công!");
      if (res.otp) {
        setForgotOtp(res.otp);
      }
    } catch (err: any) {
      setAuthError(err?.message || "Không tìm thấy tài khoản hợp lệ.");
    } finally {
      setForgotLoading(false);
    }
  };

  // Xử lý bước 2: Xác nhận OTP và đặt lại mật khẩu mới
  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotOtp.trim()) {
      setAuthError("Vui lòng nhập mã xác thực OTP 6 số!");
      return;
    }
    if (!forgotNewPassword) {
      setAuthError("Vui lòng nhập mật khẩu mới!");
      return;
    }
    if (forgotNewPassword.length < 6) {
      setAuthError("Mật khẩu mới phải có tối thiểu 6 ký tự!");
      return;
    }
    if (forgotNewPassword !== forgotConfirmPassword) {
      setAuthError("Mật khẩu xác nhận không trùng khớp!");
      return;
    }

    setForgotLoading(true);
    setAuthError(null);
    try {
      const res = await api.resetPassword({
        emailOrPhone: forgotEmailOrPhone.trim(),
        otp: forgotOtp.trim(),
        newPassword: forgotNewPassword
      });
      showToast(res.message || "Đặt lại mật khẩu thành công! Vui lòng đăng nhập lại.");
      // Tự động chuyển về tab đăng nhập và điền sẵn email/số điện thoại
      setLoginEmail(forgotEmailOrPhone.trim());
      setLoginPassword("");
      setAuthTab("login");
      setForgotStep(1);
      setForgotOtp("");
      setForgotNewPassword("");
      setForgotConfirmPassword("");
      setForgotMessage(null);
    } catch (err: any) {
      setAuthError(err?.message || "Đặt lại mật khẩu thất bại, vui lòng thử lại.");
    } finally {
      setForgotLoading(false);
    }
  };

  // Handle Logout - Xóa sạch phiên, JWT, giỏ hàng và dữ liệu form đặt hàng
  const handleLogout = () => {
    clearAuthSessionState();
    setIsUserMenuOpen(false);
    showToast("Đã đăng xuất tài khoản thành công. Giỏ hàng và dữ liệu phiên đã được xóa.");
  };

  // Add to Cart - Ngăn chặn thêm giỏ hàng nếu chưa đăng nhập hoặc vượt quá số lượng tồn kho thực tế
  const addToCart = async (product: Product, quantity = 1): Promise<boolean> => {
    if (!currentUser) {
      showToast("Vui lòng đăng nhập tài khoản để thêm sản phẩm vào giỏ hàng!");
      setAuthTab("login");
      setIsAuthModalOpen(true);
      return false;
    }

    const fallbackProd = getLiveProduct(product);
    // Luôn kiểm tra tồn kho mới nhất từ MongoDB để tránh dữ liệu giỏ hàng hoặc trang cũ bị lệch số lượng
    const serverProd = await api.getProductById(product.id);
    const effectiveProd = serverProd || fallbackProd;

    if (serverProd) {
      setStoreProducts((prev) => prev.map((p) => (p.id === serverProd.id ? serverProd : p)));
      setProducts((prev) => prev.map((p) => (p.id === serverProd.id ? serverProd : p)));
      setSelectedProduct((prev) => (prev && prev.id === serverProd.id ? serverProd : prev));
    }

    const maxStock =
      typeof effectiveProd.stockQuantity === "number"
        ? Math.max(0, effectiveProd.stockQuantity)
        : (effectiveProd.inStock ? 25 : 0);
    if (!effectiveProd.inStock || maxStock <= 0) {
      showToast("Sản phẩm hiện đang tạm hết hàng!");
      return false;
    }

    const existing = cartRef.current.find((item) => item.product.id === effectiveProd.id);
    const currentQtyInCart = existing ? existing.quantity : 0;
    if (currentQtyInCart + quantity > maxStock) {
      showToast(
        currentQtyInCart > 0
          ? `Kho chỉ còn ${maxStock} cuốn. Giỏ hàng của bạn hiện đã có ${currentQtyInCart} cuốn!`
          : `Sản phẩm "${effectiveProd.name}" trong kho chỉ còn ${maxStock} cuốn!`
      );
      return false;
    }

    let addedSuccessfully = true;
    setCart((prev) => {
      const exists = prev.find((item) => item.product.id === effectiveProd.id);
      const prevQty = exists ? exists.quantity : 0;
      if (prevQty + quantity > maxStock) {
        addedSuccessfully = false;
        return prev;
      }
      const nextCart = exists
        ? prev.map((item) =>
            item.product.id === effectiveProd.id
              ? { ...item, product: effectiveProd, quantity: item.quantity + quantity }
              : item
          )
        : [...prev, { product: effectiveProd, quantity }];
      cartRef.current = nextCart;
      saveUserCart(nextCart, currentUser);
      return nextCart;
    });

    if (!addedSuccessfully) {
      showToast(`Kho chỉ còn ${maxStock} cuốn cho sản phẩm này!`);
      return false;
    }

    // Tự động tick chọn cuốn sách vừa thêm vào giỏ hàng
    setSelectedCartIds((prev) => (prev.includes(effectiveProd.id) ? prev : [...prev, effectiveProd.id]));
    showToast(`Đã thêm "${effectiveProd.name.slice(0, 25)}..." vào giỏ hàng!`);
    return true;
  };

  // Update Cart Quantity - Kiểm soát giới hạn tồn kho theo dữ liệu thực tế từ MongoDB
  const updateQuantity = async (productId: string, delta: number) => {
    let liveProd =
      storeProducts.find((p) => p.id === productId) ||
      products.find((p) => p.id === productId) ||
      cartRef.current.find((c) => c.product.id === productId)?.product;

    if (delta > 0) {
      const serverProd = await api.getProductById(productId);
      if (serverProd) {
        liveProd = serverProd;
        setStoreProducts((prev) => prev.map((p) => (p.id === serverProd.id ? serverProd : p)));
        setProducts((prev) => prev.map((p) => (p.id === serverProd.id ? serverProd : p)));
      }
    }

    setCart((prev) => {
      let limitHit = false;
      let availableMax = 0;
      const updated = prev
        .map((item) => {
          if (item.product.id === productId) {
            const resolvedProd = liveProd || item.product;
            const maxStock =
              typeof resolvedProd.stockQuantity === "number"
                ? Math.max(0, resolvedProd.stockQuantity)
                : (resolvedProd.inStock ? 25 : 0);
            const newQty = item.quantity + delta;
            if (delta > 0 && (!resolvedProd.inStock || newQty > maxStock)) {
              limitHit = true;
              availableMax = maxStock;
              return { ...item, product: resolvedProd };
            }
            return newQty > 0 ? { ...item, product: resolvedProd, quantity: newQty } : null;
          }
          return item;
        })
        .filter(Boolean) as CartItem[];
      if (limitHit) {
        showToast(
          availableMax <= 0
            ? "Sản phẩm này hiện đã hết hàng trong kho!"
            : `Kho chỉ còn tối đa ${availableMax} cuốn sản phẩm này!`
        );
      }
      cartRef.current = updated;
      saveUserCart(updated, currentUser);
      return updated;
    });
  };

  // Remove from cart
  const removeFromCart = (productId: string) => {
    setCart((prev) => {
      const updated = prev.filter((item) => item.product.id !== productId);
      saveUserCart(updated, currentUser);
      return updated;
    });
    setSelectedCartIds((prev) => prev.filter((id) => id !== productId));
    showToast("Đã xóa sản phẩm khỏi giỏ hàng");
  };

  // Thêm / Bỏ sách yêu thích (Wishlist)
  const handleToggleWishlist = (product: Product) => {
    setWishlist((prev) => {
      const exists = prev.some((p) => p.id === product.id);
      let nextList: Product[];
      if (exists) {
        nextList = prev.filter((p) => p.id !== product.id);
        showToast(`Đã bỏ "${product.name}" khỏi danh sách yêu thích`);
      } else {
        nextList = [...prev, product];
        showToast(`Đã thêm "${product.name}" vào danh sách yêu thích ❤️`);
      }
      try {
        localStorage.setItem("bookstore_wishlist", JSON.stringify(nextList));
      } catch {
        // ignore
      }
      return nextList;
    });
  };

  // Apply Coupon (Kết nối trực tiếp MongoDB với cơ chế fallback dự phòng)
  const handleApplyCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = promoCode.trim().toUpperCase();
    if (!cleanCode) {
      showToast("Vui lòng nhập mã giảm giá!");
      return;
    }

    try {
      const res = await api.applyCoupon(cleanCode, subtotal);
      if (res && res.success && res.coupon) {
        setAppliedCouponCode(cleanCode);
        setAppliedCouponMinOrder(res.coupon.minOrderValue || 0);
        setAppliedCouponType(res.coupon.discountType || "percent");
        setAppliedCouponValue(res.coupon.discountValue || 0);
        setAppliedCouponMaxDiscount(res.coupon.maxDiscount || null);

        if (res.coupon.discountType === "percent") {
          setAppliedDiscount(res.coupon.discountValue / 100);
          setAppliedDiscountAmount(res.coupon.discountAmount || Math.round((subtotal * res.coupon.discountValue) / 100));
        } else {
          // Loại tiền cố định (fixed VND)
          const ratio = subtotal > 0 ? Math.min(1, res.coupon.discountAmount / subtotal) : 0;
          setAppliedDiscount(ratio);
          setAppliedDiscountAmount(res.coupon.discountAmount || 0);
        }
        showToast(res.message || `Áp dụng mã "${cleanCode}" thành công!`);
        return;
      } else if (res && (res.error || res.message)) {
        setAppliedCouponCode(null);
        setAppliedDiscount(0);
        setAppliedDiscountAmount(0);
        setAppliedCouponMinOrder(0);
        setAppliedCouponMaxDiscount(null);
        showToast(res.error || res.message);
        return;
      }
    } catch {
      // Fallback kiểm tra cục bộ khi chưa kết nối backend
    }

    const fallbackRules: Record<string, { min: number; value: number; type: "percent" | "fixed"; max?: number }> = {
      "BOOKWORM10": { min: 100000, value: 10, type: "percent", max: 50000 },
      "DEVOPS10": { min: 50000, value: 10, type: "percent", max: 30000 },
      "DINHBAO10": { min: 50000, value: 10, type: "percent", max: 30000 },
      "TRIAN50K": { min: 300000, value: 50000, type: "fixed" },
      "FREESHIP": { min: 150000, value: 30000, type: "fixed" },
    };

    const matchedRule = fallbackRules[cleanCode];
    if (matchedRule) {
      if (subtotal < matchedRule.min) {
        setAppliedCouponCode(null);
        setAppliedDiscount(0);
        setAppliedDiscountAmount(0);
        setAppliedCouponMinOrder(0);
        setAppliedCouponMaxDiscount(null);
        showToast(`Đơn hàng tối thiểu phải từ ${matchedRule.min.toLocaleString('vi-VN')}đ để áp dụng mã "${cleanCode}"`);
        return;
      }
      setAppliedCouponCode(cleanCode);
      setAppliedCouponMinOrder(matchedRule.min);
      setAppliedCouponType(matchedRule.type);
      setAppliedCouponValue(matchedRule.value);
      setAppliedCouponMaxDiscount(matchedRule.max || null);
      if (matchedRule.type === "percent") {
        let discount = (subtotal * matchedRule.value) / 100;
        if (matchedRule.max && discount > matchedRule.max) discount = matchedRule.max;
        setAppliedDiscount(matchedRule.value / 100);
        setAppliedDiscountAmount(Math.round(discount));
        showToast(`Áp dụng mã giảm ${matchedRule.value}% thành công!`);
      } else {
        const discount = Math.min(subtotal, matchedRule.value);
        const ratio = subtotal > 0 ? Math.min(1, discount / subtotal) : 0;
        setAppliedDiscount(ratio);
        setAppliedDiscountAmount(Math.round(discount));
        showToast(`Áp dụng mã giảm ${matchedRule.value.toLocaleString('vi-VN')}đ thành công!`);
      }
    } else {
      setAppliedCouponCode(null);
      setAppliedDiscount(0);
      setAppliedDiscountAmount(0);
      setAppliedCouponMinOrder(0);
      setAppliedCouponMaxDiscount(null);
      showToast("Mã giảm giá không hợp lệ hoặc đã hết hạn!");
    }
  };

  // Danh sách Tác giả duy nhất trích xuất tự động từ database và danh mục sách
  const authorsList = useMemo(() => {
    const set = new Set<string>();
    serverAuthors.forEach((a) => {
      if (a && a.trim()) set.add(a.trim());
    });
    INITIAL_BOOKS.forEach((p) => {
      if (p.author && p.author.trim()) set.add(p.author.trim());
    });
    products.forEach((p) => {
      if (p.author && p.author.trim()) set.add(p.author.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "vi"));
  }, [serverAuthors, products]);

  // Danh sách Nhà xuất bản duy nhất trích xuất tự động từ database và danh mục sách
  const publishersList = useMemo(() => {
    const set = new Set<string>();
    serverPublishers.forEach((p) => {
      if (p && p.trim()) set.add(p.trim());
    });
    INITIAL_BOOKS.forEach((p) => {
      if (p.publisher && p.publisher.trim()) set.add(p.publisher.trim());
    });
    products.forEach((p) => {
      if (p.publisher && p.publisher.trim()) set.add(p.publisher.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "vi"));
  }, [serverPublishers, products]);

  // Số lượng bộ lọc nâng cao đang kích hoạt
  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (selectedPriceRange !== "all") count++;
    if (selectedAuthor !== "all") count++;
    if (selectedPublisher !== "all") count++;
    if (selectedMinRating > 0) count++;
    if (onlyInStock) count++;
    return count;
  }, [selectedPriceRange, selectedAuthor, selectedPublisher, selectedMinRating, onlyInStock]);

  // Hàm thiết lập lại toàn bộ bộ lọc
  const handleResetFilters = () => {
    setSelectedPriceRange("all");
    setSelectedAuthor("all");
    setSelectedPublisher("all");
    setSelectedMinRating(0);
    setOnlyInStock(false);
    setSelectedCategory("Tất cả");
    setSearchQuery("");
  };

  // Lọc danh sách đơn hàng cho người dùng hiện tại (Cô lập đơn hàng chặt chẽ theo từng tài khoản)
  const userScopedOrders = useMemo(() => {
    // Khi đã đăng xuất (chưa đăng nhập): Tuyệt đối không hiển thị đơn hàng nào
    if (!currentUser) {
      return [];
    }
    return orders.filter((ord) => {
      // 1. Khớp theo mã định danh tài khoản (userId)
      if (ord.userId && ord.userId === currentUser.id) return true;
      // 2. Khớp theo email tài khoản
      if (ord.userEmail && ord.userEmail.toLowerCase() === currentUser.email.toLowerCase()) return true;
      // 3. Khớp theo số điện thoại đã lưu trong hồ sơ (chỉ áp dụng đối với đơn cũ legacy chưa có userId của ai)
      if (!ord.userId && currentUser.phone && ord.customerInfo?.phone && ord.customerInfo.phone === currentUser.phone) return true;
      return false;
    });
  }, [orders, currentUser]);

  // Filter & Sort Products (Đã nâng cấp lọc theo Thể loại & Loại quyển sách)
  const filteredProducts = useMemo(() => {
    const result = products.filter((item) => {
      // 1. Lọc theo danh mục thể loại (Hỗ trợ chuẩn hóa đồng bộ với MongoDB)
      const matchCat =
        selectedCategory === "Tất cả" ||
        item.category === selectedCategory ||
        normalizeCategoryName(item.category) === selectedCategory;

      // 3. Lọc theo từ khóa tìm kiếm
      const query = searchQuery.toLowerCase().trim();
      const matchQuery =
        !query ||
        item.name.toLowerCase().includes(query) ||
        item.description.toLowerCase().includes(query) ||
        (item.author && item.author.toLowerCase().includes(query)) ||
        (item.publisher && item.publisher.toLowerCase().includes(query)) ||
        (item.isbn && item.isbn.toLowerCase().includes(query));

      // 4. Lọc theo khoảng giá
      let matchPrice = true;
      if (selectedPriceRange === "under-100k") {
        matchPrice = item.price < 100000;
      } else if (selectedPriceRange === "100k-250k") {
        matchPrice = item.price >= 100000 && item.price <= 250000;
      } else if (selectedPriceRange === "250k-500k") {
        matchPrice = item.price > 250000 && item.price <= 500000;
      } else if (selectedPriceRange === "over-500k") {
        matchPrice = item.price > 500000;
      }

      // 5. Lọc theo tác giả (hỗ trợ kiểm tra không phân biệt hoa thường)
      const matchAuthor =
        selectedAuthor === "all" ||
        (item.author != null && item.author.trim().toLowerCase() === selectedAuthor.trim().toLowerCase());

      // 6. Lọc theo nhà xuất bản (hỗ trợ kiểm tra không phân biệt hoa thường)
      const matchPublisher =
        selectedPublisher === "all" ||
        (item.publisher != null && item.publisher.trim().toLowerCase() === selectedPublisher.trim().toLowerCase());

      // 7. Lọc theo đánh giá tối thiểu
      const matchRating =
        selectedMinRating === 0 || item.rating >= selectedMinRating;

      // 8. Lọc theo trạng thái còn hàng trong kho
      const stock = item.stockQuantity ?? (item.inStock ? 25 : 0);
      const matchStock = !onlyInStock || (item.inStock && stock > 0);

      return (
        matchCat &&
        matchQuery &&
        matchPrice &&
        matchAuthor &&
        matchPublisher &&
        matchRating &&
        matchStock
      );
    });

    if (sortBy === "price-asc") {
      result.sort((a, b) => a.price - b.price);
    } else if (sortBy === "price-desc") {
      result.sort((a, b) => b.price - a.price);
    } else if (sortBy === "rating") {
      result.sort((a, b) => b.rating - a.rating);
    }

    return result;
  }, [
    products,
    selectedCategory,
    searchQuery,
    sortBy,
    selectedPriceRange,
    selectedAuthor,
    selectedPublisher,
    selectedMinRating,
    onlyInStock,
  ]);

  // Tự động reset trang về 1 khi người dùng đổi bất kỳ bộ lọc nào
  useEffect(() => {
    setCurrentPage(1);
  }, [
    selectedCategory,
    searchQuery,
    sortBy,
    itemsPerPage,
    selectedPriceRange,
    selectedAuthor,
    selectedPublisher,
    selectedMinRating,
    onlyInStock,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / itemsPerPage));

  // Cắt danh sách sản phẩm hiển thị trên trang hiện tại theo phân trang
  const paginatedProducts = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return filteredProducts.slice(startIndex, startIndex + itemsPerPage);
  }, [filteredProducts, currentPage, itemsPerPage]);

  // Server-Side State cho Cửa Hàng (Storefront): Phân trang kết nối trực tiếp với 150 cuốn sách trong MongoDB
  const [storeProducts, setStoreProducts] = useState<Product[]>([]);
  const [totalStoreProducts, setTotalStoreProducts] = useState<number>(150);
  const [totalStorePages, setTotalStorePages] = useState<number>(13);
  const [isLoadingStoreProducts, setIsLoadingStoreProducts] = useState<boolean>(false);
  const [hasFetchedStoreProducts, setHasFetchedStoreProducts] = useState<boolean>(false);

  // Debounce tìm kiếm cửa hàng 300ms
  const [debouncedStoreSearch, setDebouncedStoreSearch] = useState(searchQuery);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedStoreSearch(searchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Bộ nhớ đệm phân trang Cửa Hàng (In-Memory Page Cache) - Lật trang siêu tốc 0ms
  const storePageCacheRef = useRef<Map<string, { data: Product[]; count: number; totalPages: number }>>(new Map());

  // Hàm tải trước trang dữ liệu ngầm (Smart Background & Hover Prefetching)
  const prefetchStorePage = async (targetPage: number) => {
    if (targetPage < 1 || (totalStorePages > 0 && targetPage > totalStorePages)) return;

    let minP: number | undefined;
    let maxP: number | undefined;
    if (selectedPriceRange === "under-100k") maxP = 100000;
    else if (selectedPriceRange === "100k-250k") { minP = 100000; maxP = 250000; }
    else if (selectedPriceRange === "250k-500k") { minP = 250000; maxP = 500000; }
    else if (selectedPriceRange === "over-500k") minP = 500000;

    let sortParam = "default";
    if (sortBy === "price-asc") sortParam = "price_asc";
    else if (sortBy === "price-desc") sortParam = "price_desc";
    else if (sortBy === "rating") sortParam = "rating_desc";

    const cacheKey = `${targetPage}-${itemsPerPage}-${selectedCategory}-${debouncedStoreSearch}-${selectedPriceRange}-${selectedAuthor}-${selectedPublisher}-${selectedMinRating}-${sortBy}-${onlyInStock}`;
    if (storePageCacheRef.current.has(cacheKey)) return;

    try {
      const res = await api.getProducts({
        page: targetPage,
        limit: itemsPerPage,
        category: selectedCategory,
        search: debouncedStoreSearch,
        stock: onlyInStock ? "in_stock" : "all",
        minPrice: minP,
        maxPrice: maxP,
        rating: selectedMinRating > 0 ? selectedMinRating : undefined,
        sortBy: sortParam,
        author: selectedAuthor !== "all" ? selectedAuthor : undefined,
        publisher: selectedPublisher !== "all" ? selectedPublisher : undefined,
        lite: true
      });
      if (res && res.data) {
        const count = res.count ?? res.totalAllCount ?? res.data.length;
        const totalP = res.totalPages || Math.ceil(count / itemsPerPage) || 1;
        storePageCacheRef.current.set(cacheKey, {
          data: res.data,
          count,
          totalPages: totalP
        });
      }
    } catch {
      // Tải trước ngầm không làm gián đoạn UI
    }
  };

  // Reset trang về 1 khi người dùng đổi thể loại, từ khóa tìm kiếm hoặc bộ lọc giá/sao/sắp xếp/tác giả/nhà xuất bản
  useEffect(() => {
    setCurrentPage(1);
  }, [selectedCategory, debouncedStoreSearch, selectedPriceRange, selectedAuthor, selectedPublisher, selectedMinRating, sortBy, onlyInStock]);

  // Hàm tải dữ liệu phân trang máy chủ cho Cửa Hàng kết nối 100% MongoDB (hỗ trợ cập nhật ngầm không chớp màn hình)
  const fetchStoreProducts = async (
    page = currentPage,
    limit = itemsPerPage,
    forceRefresh = false,
    isSilent = false
  ) => {
    // Chuyển đổi khoảng giá sang giá trị số
    let minP: number | undefined;
    let maxP: number | undefined;
    if (selectedPriceRange === "under-100k") maxP = 100000;
    else if (selectedPriceRange === "100k-250k") { minP = 100000; maxP = 250000; }
    else if (selectedPriceRange === "250k-500k") { minP = 250000; maxP = 500000; }
    else if (selectedPriceRange === "over-500k") minP = 500000;

    let sortParam = "default";
    if (sortBy === "price-asc") sortParam = "price_asc";
    else if (sortBy === "price-desc") sortParam = "price_desc";
    else if (sortBy === "rating") sortParam = "rating_desc";

    const cacheKey = `${page}-${limit}-${selectedCategory}-${debouncedStoreSearch}-${selectedPriceRange}-${selectedAuthor}-${selectedPublisher}-${selectedMinRating}-${sortBy}-${onlyInStock}`;
    if (!forceRefresh && storePageCacheRef.current.has(cacheKey)) {
      const cached = storePageCacheRef.current.get(cacheKey)!;
      setStoreProducts(cached.data);
      setTotalStoreProducts(cached.count);
      setTotalStorePages(cached.totalPages);
      setHasFetchedStoreProducts(true);

      // Tự động tải trước trang tiếp theo và trang trước đó từ bộ nhớ đệm
      if (page < cached.totalPages) {
        setTimeout(() => prefetchStorePage(page + 1), 60);
      }
      if (page > 1) {
        setTimeout(() => prefetchStorePage(page - 1), 120);
      }
      return; // Phản hồi tức thì 0ms!
    }

    if (!isSilent) {
      setIsLoadingStoreProducts(true);
    }
    try {
      const res = await api.getProducts({
        page,
        limit,
        category: selectedCategory,
        search: debouncedStoreSearch,
        stock: onlyInStock ? "in_stock" : "all",
        minPrice: minP,
        maxPrice: maxP,
        rating: selectedMinRating > 0 ? selectedMinRating : undefined,
        sortBy: sortParam,
        author: selectedAuthor !== "all" ? selectedAuthor : undefined,
        publisher: selectedPublisher !== "all" ? selectedPublisher : undefined,
        lite: true
      });
      if (res && res.data) {
        const count = res.count ?? res.totalAllCount ?? res.data.length;
        const totalP = res.totalPages || Math.ceil(count / limit) || 1;

        setStoreProducts((prev) => {
          const prevSig = prev.map((p) => `${p.id}_${p.stockQuantity}_${p.inStock}_${p.price}_${p.rating}_${p.reviewsCount}`).join("|");
          const newSig = res.data.map((p) => `${p.id}_${p.stockQuantity}_${p.inStock}_${p.price}_${p.rating}_${p.reviewsCount}`).join("|");
          return prevSig === newSig ? prev : res.data;
        });

        // Đồng bộ danh sách sản phẩm chung & chi tiết sách đang xem nếu có thay đổi tồn kho/giá
        setProducts((prev) => {
          if (prev.length === 0 || prev === INITIAL_BOOKS) {
            return applyRatingBalancing(res.data);
          }
          const freshMap = new Map(res.data.map((p) => [p.id, p]));
          let changed = false;
          const next = prev.map((p) => {
            const f = freshMap.get(p.id);
            if (f && (f.stockQuantity !== p.stockQuantity || f.inStock !== p.inStock || f.price !== p.price || f.rating !== p.rating || f.reviewsCount !== p.reviewsCount)) {
              changed = true;
              return f;
            }
            return p;
          });
          return changed ? next : prev;
        });

        setSelectedProduct((prev) => {
          if (!prev) return prev;
          const matched = res.data.find((p) => p.id === prev.id);
          if (matched && (matched.stockQuantity !== prev.stockQuantity || matched.inStock !== prev.inStock || matched.price !== prev.price || matched.rating !== prev.rating || matched.reviewsCount !== prev.reviewsCount)) {
            return matched;
          }
          return prev;
        });

        setTotalStoreProducts(count);
        setTotalStorePages(totalP);
        setHasFetchedStoreProducts(true);
        storePageCacheRef.current.set(cacheKey, {
          data: res.data,
          count,
          totalPages: totalP
        });
        // Tự động tải trước trang kế tiếp & trang trước đó ngay sau khi tải trang hiện tại
        if (!isSilent) {
          if (page < totalP) {
            setTimeout(() => prefetchStorePage(page + 1), 60);
          }
          if (page > 1) {
            setTimeout(() => prefetchStorePage(page - 1), 120);
          }
        }
      }
    } catch (err) {
      if (!isSilent) {
        console.error("Lỗi khi tải sản phẩm phân trang cửa hàng:", err);
        // Khi có lỗi từ server, đánh dấu đã load và gán rỗng để không âm thầm fallback về 35 sách mẫu
        setHasFetchedStoreProducts(true);
        setStoreProducts([]);
        setTotalStoreProducts(0);
        setTotalStorePages(1);
      }
    } finally {
      if (!isSilent) {
        setIsLoadingStoreProducts(false);
      }
    }
  };

  useEffect(() => {
    fetchStoreProducts(currentPage, itemsPerPage);
  }, [currentPage, itemsPerPage, selectedCategory, debouncedStoreSearch, selectedPriceRange, selectedAuthor, selectedPublisher, selectedMinRating, sortBy, onlyInStock]);

  // Lấy bản ghi sản phẩm mới nhất từ storeProducts hoặc products trong bộ nhớ
  const getLiveProduct = useCallback(
    (prod: Product): Product => {
      return (
        storeProducts.find((p) => p.id === prod.id) ||
        products.find((p) => p.id === prod.id) ||
        prod
      );
    },
    [storeProducts, products]
  );

  // Phát tín hiệu đồng bộ sản phẩm & tồn kho tức thì giữa Admin và Khách hàng
  const broadcastProductsSync = useCallback(() => {
    try {
      const ch = new BroadcastChannel("bookstore_products_sync");
      ch.postMessage({ type: "PRODUCTS_UPDATED" });
      ch.close();
    } catch {
      // ignore
    }
    try {
      window.dispatchEvent(new CustomEvent("bookstore_products_sync"));
    } catch {
      // ignore
    }
  }, []);

  // Đồng bộ tồn kho & thông tin mới nhất từ MongoDB cho các sản phẩm đang nằm trong giỏ hàng
  const syncCartProductsWithServer = useCallback(
    async (targetIds?: string[]) => {
      const itemsToSync = targetIds
        ? cartRef.current.filter((it) => targetIds.includes(it.product.id))
        : cartRef.current;
      if (itemsToSync.length === 0) return;

      const uniqueIds = Array.from(new Set(itemsToSync.map((it) => it.product.id)));
      const fetchedList = await Promise.all(
        uniqueIds.map((id) => api.getProductById(id).catch(() => null))
      );
      const freshMap = new Map<string, Product>();
      fetchedList.forEach((p) => {
        if (p) freshMap.set(p.id, p);
      });
      if (freshMap.size === 0) return;

      setCart((prev) => {
        let changed = false;
        const nextCart = prev.map((item) => {
          const fresh = freshMap.get(item.product.id);
          if (!fresh) return item;
          if (
            fresh.stockQuantity !== item.product.stockQuantity ||
            fresh.inStock !== item.product.inStock ||
            fresh.price !== item.product.price ||
            fresh.name !== item.product.name
          ) {
            changed = true;
            return { ...item, product: fresh };
          }
          return item;
        });
        if (!changed) return prev;
        cartRef.current = nextCart;
        saveUserCart(nextCart, currentUser);
        return nextCart;
      });

      setStoreProducts((prev) =>
        prev.map((p) => freshMap.get(p.id) || p)
      );
      setProducts((prev) =>
        prev.map((p) => freshMap.get(p.id) || p)
      );
      setSelectedProduct((prev) =>
        prev && freshMap.has(prev.id) ? freshMap.get(prev.id)! : prev
      );
    },
    [currentUser]
  );

  // Đồng bộ liên tục sản phẩm, tồn kho, giá bán & giỏ hàng giữa Admin và User (Real-time Broadcast + Silent Polling 4s không chớp màn hình)
  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    const handleProductsSyncSignal = () => {
      storePageCacheRef.current.clear();
      fetchStoreProducts(currentPage, itemsPerPage, true, true);
      if (selectedProduct?.id) {
        api.getProductById(selectedProduct.id).then((fresh) => {
          if (fresh) setSelectedProduct((prev) => (prev && prev.id === fresh.id ? fresh : prev));
        }).catch(() => {});
      }
      if (cartRef.current.length > 0) {
        syncCartProductsWithServer();
      }
    };

    try {
      channel = new BroadcastChannel("bookstore_products_sync");
      channel.onmessage = () => handleProductsSyncSignal();
    } catch {
      // ignore
    }
    window.addEventListener("bookstore_products_sync", handleProductsSyncSignal);

    const syncProductsInterval = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (activeTab === "admin") return;

      if (activeTab === "products") {
        if (selectedProduct?.id) {
          api.getProductById(selectedProduct.id).then((fresh) => {
            if (!fresh) return;
            setSelectedProduct((prev) => {
              if (!prev || prev.id !== fresh.id) return prev;
              if (
                prev.stockQuantity === fresh.stockQuantity &&
                prev.inStock === fresh.inStock &&
                prev.price === fresh.price &&
                prev.rating === fresh.rating &&
                prev.reviewsCount === fresh.reviewsCount &&
                prev.name === fresh.name
              ) {
                return prev;
              }
              return fresh;
            });
          }).catch(() => {});
        } else {
          fetchStoreProducts(currentPage, itemsPerPage, true, true);
        }
      }

      if ((activeTab === "cart" || isCheckoutOpen) && cartRef.current.length > 0) {
        syncCartProductsWithServer();
      }
    }, 4000);

    return () => {
      channel?.close();
      window.removeEventListener("bookstore_products_sync", handleProductsSyncSignal);
      clearInterval(syncProductsInterval);
    };
  }, [activeTab, currentPage, itemsPerPage, selectedProduct?.id, isCheckoutOpen, selectedCategory, debouncedStoreSearch, selectedPriceRange, selectedAuthor, selectedPublisher, selectedMinRating, sortBy, onlyInStock, syncCartProductsWithServer]);

  // Kết nối Server-Sent Events (SSE) đẩy cập nhật 0ms từ Server sang User không cần F5
  useRealtimeEvent("orders_updated", () => {
    refreshOrders(true);
  });

  useRealtimeEvent(["products_updated", "reviews_updated"], () => {
    storePageCacheRef.current.clear();
    fetchStoreProducts(currentPage, itemsPerPage, true, true);
    if (selectedProduct?.id) {
      api.getProductById(selectedProduct.id).then((fresh) => {
        if (fresh) {
          setSelectedProduct((prev) => (prev && prev.id === fresh.id ? fresh : prev));
        }
      }).catch(() => {});
    }
    if (cartRef.current.length > 0) {
      syncCartProductsWithServer();
    }
  });

  useRealtimeEvent("categories_updated", () => {
    fetchCategories();
  });

  useRealtimeEvent("notifications_updated", () => {
    if (currentUser) {
      fetchNotifications();
    }
  });

  useRealtimeEvent("users_updated", () => {
    if (currentUser && getAuthToken()) {
      api.getMe().then((meUser) => {
        if (!meUser) {
          clearAuthSessionState();
          return;
        }
        setCurrentUser((prev) => {
          if (!prev) return prev;
          if (
            prev.name === meUser.name &&
            prev.phone === meUser.phone &&
            prev.address === (meUser.address || "") &&
            prev.avatarUrl === (meUser.avatarUrl || DEFAULT_AVATAR) &&
            prev.role === meUser.role
          ) {
            return prev;
          }
          const updated: UserProfile = {
            ...prev,
            name: meUser.name,
            phone: meUser.phone,
            address: meUser.address || "",
            avatarUrl: meUser.avatarUrl || DEFAULT_AVATAR,
            role: meUser.role
          };
          localStorage.setItem("bookstore_user", JSON.stringify(updated));
          return updated;
        });
      }).catch(() => {});
    }
  });

  // Khi có bộ lọc hoặc tìm kiếm hoặc đã nạp từ server, hiển thị kết quả máy chủ (kể cả 0 cuốn)
  const isStoreFilterActive = Boolean(debouncedStoreSearch || selectedCategory !== "Tất cả" || selectedPriceRange !== "all" || selectedAuthor !== "all" || selectedPublisher !== "all" || selectedMinRating > 0 || onlyInStock);
  const displayStoreProducts = isStoreFilterActive || hasFetchedStoreProducts ? storeProducts : paginatedProducts;
  const displayTotalStoreProducts = isStoreFilterActive || hasFetchedStoreProducts ? totalStoreProducts : filteredProducts.length;
  const displayTotalStorePages = isStoreFilterActive || hasFetchedStoreProducts ? totalStorePages : totalPages;

  // Đảm bảo trang hiện tại không vượt quá tổng số trang hiển thị của Cửa Hàng (10.549 cuốn MongoDB)
  useEffect(() => {
    if (currentPage > displayTotalStorePages && displayTotalStorePages > 0) {
      setCurrentPage(displayTotalStorePages);
    }
  }, [currentPage, displayTotalStorePages]);

  // Cart Calculations - Tính toán dựa trên các sản phẩm được tick chọn để mua trước
  const selectedCartItems = useMemo(() => {
    return cart.filter((item) => selectedCartIds.includes(item.product.id));
  }, [cart, selectedCartIds]);

  const totalItemsCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const selectedItemsCount = selectedCartItems.reduce((sum, item) => sum + item.quantity, 0);

  const subtotal = selectedCartItems.reduce(
    (sum, item) => sum + item.product.price * item.quantity,
    0
  );
  // Tính toán số tiền giảm giá chính xác có áp trần maxDiscount cho mã phần trăm (%)
  let calculatedDiscount = 0;
  if (appliedCouponCode) {
    if (appliedCouponCode === "FREESHIP") {
      // Mã FREESHIP là voucher miễn phí vận chuyển toàn quốc (30.000₫), miễn phí cước ship trực tiếp
      // Không trừ đúp thêm 30.000₫ vào tiền hàng sách
      calculatedDiscount = 0;
    } else if (appliedCouponType === "percent") {
      calculatedDiscount = (subtotal * (appliedCouponValue || (appliedDiscount * 100))) / 100;
      if (appliedCouponMaxDiscount && appliedCouponMaxDiscount > 0 && calculatedDiscount > appliedCouponMaxDiscount) {
        calculatedDiscount = appliedCouponMaxDiscount;
      }
    } else {
      calculatedDiscount = Math.min(subtotal, appliedCouponValue || appliedDiscountAmount);
    }
  }
  const discountAmount = appliedCouponCode ? Math.round(calculatedDiscount) : 0;

  // Chính sách Freeship: Toàn bộ đơn hàng áp dụng phí chuẩn 30.000₫ trừ khi người dùng áp mã voucher FREESHIP
  const isFreeshipApplied = appliedCouponCode === "FREESHIP";
  const shippingFee = subtotal === 0 ? 0 : (isFreeshipApplied ? 0 : 30000);
  const finalTotal = Math.max(0, subtotal - discountAmount + shippingFee);

  // Tự động kiểm tra và thu hồi mã giảm giá nếu số lượng/mặt hàng giảm khiến subtotal < minOrderValue
  useEffect(() => {
    if (!appliedCouponCode) return;

    // Nếu giỏ hàng rỗng hoặc tạm tính dưới mức tối thiểu yêu cầu của voucher
    if (subtotal === 0 || subtotal < appliedCouponMinOrder) {
      const revokedCode = appliedCouponCode;
      const minRequired = appliedCouponMinOrder;
      setAppliedCouponCode(null);
      setAppliedDiscount(0);
      setAppliedDiscountAmount(0);
      setAppliedCouponMinOrder(0);
      setAppliedCouponMaxDiscount(null);
      showToast(
        `Đơn hàng (${subtotal.toLocaleString("vi-VN")}đ) chưa đạt tối thiểu ${minRequired.toLocaleString("vi-VN")}đ. Đã hủy mã "${revokedCode}"!`
      );
      return;
    }

    // Nếu vẫn đủ điều kiện, tự động tính toán lại số tiền giảm theo subtotal mới
    if (appliedCouponType === "percent") {
      let discount = (subtotal * appliedCouponValue) / 100;
      if (appliedCouponMaxDiscount && appliedCouponMaxDiscount > 0 && discount > appliedCouponMaxDiscount) {
        discount = appliedCouponMaxDiscount;
      }
      setAppliedDiscount(appliedCouponValue / 100);
      setAppliedDiscountAmount(Math.round(discount));
    } else {
      const discount = Math.min(subtotal, appliedCouponValue);
      const ratio = subtotal > 0 ? Math.min(1, discount / subtotal) : 0;
      setAppliedDiscount(ratio);
      setAppliedDiscountAmount(Math.round(discount));
    }
  }, [subtotal, appliedCouponCode, appliedCouponMinOrder, appliedCouponType, appliedCouponValue, appliedCouponMaxDiscount]);

  // Xử lý tạo đơn hàng & điều hướng thanh toán chính xác (chỉ đặt các sản phẩm đã tick chọn và xác nhận tồn kho với MongoDB)
  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingOrder) return;
    // Bắt buộc phải đăng nhập tài khoản trước khi đặt hàng
    if (!currentUser) {
      showToast("Vui lòng đăng nhập tài khoản trước khi đặt hàng!");
      setIsCheckoutOpen(false);
      setAuthTab("login");
      setIsAuthModalOpen(true);
      return;
    }
    // Ngăn chặn tạo đơn hàng khi giỏ rỗng
    if (cart.length === 0) {
      showToast("Giỏ hàng của bạn đang trống! Vui lòng chọn sách trước khi đặt hàng.");
      setIsCheckoutOpen(false);
      return;
    }
    // Ngăn chặn khi chưa tick chọn sản phẩm nào
    if (selectedCartItems.length === 0) {
      showToast("Vui lòng tick chọn ít nhất 1 cuốn sách trong giỏ hàng bạn muốn mua trước!");
      return;
    }
    if (!customerInfo.fullName || !customerInfo.phone || !customerInfo.address) {
      showToast("Vui lòng điền đầy đủ họ tên, số điện thoại và địa chỉ giao hàng!");
      return;
    }
    const cleanPhone = customerInfo.phone.replace(/[\s.-]/g, "");
    const vnPhoneRegex = /^(0|\+84)(3|5|7|8|9)[0-9]{8}$/;
    if (!vnPhoneRegex.test(cleanPhone)) {
      showToast("Số điện thoại nhận hàng không hợp lệ (cần 10 chữ số, VD: 0905123456)!");
      return;
    }

    const generatedId = "DB-" + Math.floor(100000 + Math.random() * 900000);
    // Ghi nhận chính xác số tiền cần thanh toán cho các sản phẩm đã tick chọn
    const orderTotalToPay = finalTotal;
    // Ghi nhận mã giảm giá và số tiền giảm thực tế vào đơn hàng
    const finalCouponCode = appliedCouponCode ? appliedCouponCode : undefined;
    const finalDiscountAmt = discountAmount > 0 ? discountAmount : (appliedDiscountAmount || 0);

    setIsSubmittingOrder(true);
    try {
      // Gửi đơn hàng lên Backend MongoDB và CHỜ phản hồi kiểm tra tồn kho thực tế trước khi chốt đơn
      const createRes = await api.createOrder({
        id: generatedId,
        customerInfo: { ...customerInfo },
        items: [...selectedCartItems],
        totalAmount: orderTotalToPay,
        paymentMethod: customerInfo.paymentMethod,
        couponCode: finalCouponCode,
        discountAmount: finalDiscountAmt,
        isPaid: false
      });

      const createdOrder: OrderRecord = createRes?.data || {
        id: generatedId,
        date: new Date().toLocaleDateString("vi-VN"),
        items: [...selectedCartItems],
        totalAmount: orderTotalToPay,
        paymentMethod: customerInfo.paymentMethod,
        status: "Chờ xác nhận",
        customerInfo: { ...customerInfo },
        userId: currentUser.id,
        userEmail: currentUser.email,
        couponCode: finalCouponCode,
        discountAmount: finalDiscountAmt,
        isPaid: false,
        isReviewed: false,
      };

      setCurrentOrderId(createdOrder.id);
      setPaymentOrderTotal(orderTotalToPay);

      // Lưu địa chỉ giao hàng vào danh sách địa chỉ đã sử dụng của khách hàng để gợi ý cho các lần sau
      if (currentUser?.id && customerInfo.address?.trim()) {
        try {
          const key = `bookstore_saved_addresses_${currentUser.id}`;
          const existing: string[] = JSON.parse(localStorage.getItem(key) || "[]");
          const updated = Array.from(new Set([customerInfo.address.trim(), ...existing]));
          localStorage.setItem(key, JSON.stringify(updated));
        } catch {}
      }

      const updatedOrders = [createdOrder, ...orders];
      setOrders(updatedOrders);
      try {
        localStorage.setItem("bookstore_orders", JSON.stringify(updatedOrders));
      } catch {
        // ignore
      }

      // Xóa khỏi giỏ hàng CHỈ các sản phẩm đã được tick mua, GIỮ LẠI các sản phẩm chưa tick mua
      setCart((prev) => {
        const remainingCart = prev.filter((item) => !selectedCartIds.includes(item.product.id));
        cartRef.current = remainingCart;
        saveUserCart(remainingCart, currentUser);
        return remainingCart;
      });
      setSelectedCartIds([]);
      setAppliedDiscount(0);
      setPromoCode("");
      setAppliedCouponCode(null);
      setAppliedDiscountAmount(0);
      setAppliedCouponMinOrder(0);
      setAppliedCouponMaxDiscount(null);

      // Đóng hoàn toàn Checkout modal
      setIsCheckoutOpen(false);
      setOrderSuccess(false);

      // Làm mới lại tồn kho sản phẩm, thông báo & phát tín hiệu đồng bộ sang Admin ngay lập tức
      storePageCacheRef.current.clear();
      fetchStoreProducts(currentPage, itemsPerPage, true, true);
      fetchNotifications();
      broadcastProductsSync();
      try {
        const channel = new BroadcastChannel("bookstore_orders_sync");
        channel.postMessage({
          type: "ORDER_CREATED",
          newOrder: createdOrder,
          orders: updatedOrders,
        });
        channel.close();
      } catch {
        // ignore
      }

      if (customerInfo.paymentMethod === "banking") {
        setIsPaymentQROpen(true);
      } else if (customerInfo.paymentMethod === "vnpay" || customerInfo.paymentMethod === "momo") {
        setSimulatorMethod(customerInfo.paymentMethod as "vnpay" | "momo");
        setIsPaymentSimulatorOpen(true);
      } else {
        // Đơn hàng COD Tiền mặt
        switchTab("orders");
        showToast("Đặt hàng thành công! Các sản phẩm chưa chọn vẫn được giữ lại trong giỏ hàng.");
      }
    } catch (err: any) {
      // Backend từ chối đơn (do hết hàng / đặt vượt tồn kho / sai mã giảm giá) -> báo lỗi rõ và đồng bộ lại số tồn kho
      showToast(err?.message || "Không thể đặt hàng. Vui lòng kiểm tra lại số lượng tồn kho!", "error");
      syncCartProductsWithServer(selectedCartItems.map((i) => i.product.id));
      storePageCacheRef.current.clear();
      fetchStoreProducts(currentPage, itemsPerPage, true, true);
    } finally {
      setIsSubmittingOrder(false);
    }
  };

  // Handle Contact Submit - Tự động nhận diện thông tin nếu độc giả đã đăng nhập
  const handleContactSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const senderName = currentUser?.name || contactForm.name.trim();
    const senderPhone = currentUser?.phone || contactForm.phone.trim();
    const senderEmail = currentUser?.email || contactForm.email.trim();

    // Đối với khách chưa đăng nhập, bắt buộc phải nhập họ tên và số điện thoại
    if (!currentUser && (!contactForm.name.trim() || !contactForm.phone.trim())) {
      showToast("Vui lòng nhập đầy đủ họ tên và số điện thoại liên hệ!");
      return;
    }

    // Nội dung lời nhắn là bắt buộc đối với tất cả
    if (!contactForm.message.trim()) {
      showToast("Vui lòng nhập nội dung lời nhắn hoặc yêu cầu hỗ trợ!");
      return;
    }

    setContactSubmitted(true);
    showToast(`Cảm ơn ${senderName || "bạn"}! BookStore đã nhận được lời nhắn và sẽ liên hệ hỗ trợ bạn sớm nhất.`);
    setContactForm({ name: "", email: "", phone: "", message: "" });
  };

  // Product CRUD Handlers for Admin
  const handleAddProduct = (newProd: Product) => {
    api.createProduct(newProd)
      .then(() => {
        storePageCacheRef.current.clear();
        fetchStoreProducts(currentPage, itemsPerPage, true, true);
        broadcastProductsSync();
      })
      .catch(console.error);
    const updated = [newProd, ...products];
    setProducts(updated);
    showToast(`Đã thêm sản phẩm "${newProd.name}" thành công!`);
  };

  const handleUpdateProduct = (updatedProd: Product) => {
    api.updateProduct(updatedProd.id, updatedProd)
      .then(() => {
        storePageCacheRef.current.clear();
        fetchStoreProducts(currentPage, itemsPerPage, true, true);
        broadcastProductsSync();
      })
      .catch(console.error);
    const updated = products.map((p) => (p.id === updatedProd.id ? updatedProd : p));
    setProducts(updated);
    setStoreProducts((prev) => prev.map((p) => (p.id === updatedProd.id ? updatedProd : p)));
    setSelectedProduct((prev) => (prev && prev.id === updatedProd.id ? updatedProd : prev));
    setCart((prev) => {
      const nextCart = prev.map((item) =>
        item.product.id === updatedProd.id ? { ...item, product: updatedProd } : item
      );
      cartRef.current = nextCart;
      saveUserCart(nextCart, currentUser);
      return nextCart;
    });
    showToast(`Đã cập nhật sản phẩm "${updatedProd.name}"!`);
  };

  const handleDeleteProduct = (productId: string) => {
    api.deleteProduct(productId)
      .then(() => {
        storePageCacheRef.current.clear();
        fetchStoreProducts(currentPage, itemsPerPage, true, true);
        broadcastProductsSync();
      })
      .catch(console.error);
    const updated = products.filter((p) => p.id !== productId);
    setProducts(updated);
    setStoreProducts((prev) => prev.filter((p) => p.id !== productId));
    setCart((prev) => {
      const nextCart = prev.filter((item) => item.product.id !== productId);
      cartRef.current = nextCart;
      saveUserCart(nextCart, currentUser);
      return nextCart;
    });
    showToast("Đã xóa sản phẩm khỏi hệ thống!");
  };

  const handleResetDefaultProducts = () => {
    storePageCacheRef.current.clear();
    api.getProducts().then((res) => {
      if (res && res.data) setProducts(res.data);
    });
    fetchStoreProducts(currentPage, itemsPerPage, true, true);
    showToast("Đã đồng bộ lại danh sách sản phẩm từ MongoDB!");
  };

  // Cập nhật trạng thái đơn hàng (Admin hoặc hệ thống / Khách hủy đơn)
  const handleUpdateOrderStatus = async (
    orderId: string,
    newStatus: OrderStatus,
    extraData?: any
  ) => {
    try {
      await api.updateOrderStatus(orderId, newStatus, extraData);
      if (newStatus === "Đã hủy") {
        showToast(`Đã hủy đơn hàng #${orderId} và hoàn trả số lượng sách về kho!`);
      } else {
        showToast(`Đã cập nhật đơn hàng #${orderId} sang "${newStatus}"!`);
      }
    } catch (err: any) {
      console.error("[App] Lỗi cập nhật trạng thái đơn hàng:", err);
      showToast(err?.message || "Không thể cập nhật trạng thái đơn hàng. Vui lòng thử lại!", "error");
      refreshOrders(true);
      return;
    }
    const updated = orders.map((ord) =>
      ord.id === orderId
        ? {
            ...ord,
            status: newStatus,
            // Nếu đơn hoàn tất thì đánh dấu đã thanh toán thành công
            isPaid: newStatus === "Hoàn tất" ? true : ord.isPaid,
            ...(extraData || {}),
          }
        : ord
    );
    setOrders(updated);
    try {
      localStorage.setItem("bookstore_orders", JSON.stringify(updated));
    } catch {
      // ignore
    }

    // Làm mới lại dữ liệu từ server MongoDB (chạy ngầm để không chớp)
    refreshOrders(orders.length > 0);
    fetchNotifications();

    // Khi hủy đơn, đồng bộ lại tồn kho & trạng thái Còn hàng ngay lập tức trên Storefront, Giỏ hàng và Admin
    if (newStatus === "Đã hủy") {
      const targetOrder = orders.find((o) => o.id === orderId);
      const affectedIds = targetOrder?.items?.map((it) => it.product?.id).filter(Boolean) as string[] | undefined;
      storePageCacheRef.current.clear();
      fetchStoreProducts(currentPage, itemsPerPage, true, true);
      syncCartProductsWithServer(affectedIds);
      if (selectedProduct && affectedIds?.includes(selectedProduct.id)) {
        api.getProductById(selectedProduct.id).then((fresh) => {
          if (fresh) setSelectedProduct(fresh);
        }).catch(() => {});
      }
      broadcastProductsSync();
    }

    // Phát tín hiệu Real-time BroadcastChannel sang các tab khác của khách hàng (cập nhật 0ms)
    try {
      const channel = new BroadcastChannel("bookstore_orders_sync");
      channel.postMessage({
        type: "ORDER_STATUS_UPDATED",
        orderId,
        newStatus,
        orders: updated,
      });
      channel.close();
    } catch {
      // ignore
    }
  };

  // Xác nhận đã nhận hàng (Ở phần chờ giao hàng -> chuyển sang Đánh giá)
  const handleConfirmReceived = (orderId: string) => {
    const updated = orders.map((ord) => {
      if (ord.id === orderId) {
        return {
          ...ord,
          status: "Hoàn tất" as const,
          receivedAt: new Date().toISOString(),
          isReviewed: false,
          isPaid: true,
        };
      }
      return ord;
    });

    setOrders(updated);
    try {
      localStorage.setItem("bookstore_orders", JSON.stringify(updated));
    } catch {
      // ignore
    }

    // Phát tín hiệu Real-time BroadcastChannel
    try {
      const channel = new BroadcastChannel("bookstore_orders_sync");
      channel.postMessage({
        type: "ORDER_STATUS_UPDATED",
        orderId,
        newStatus: "Hoàn tất",
        orders: updated,
      });
      channel.close();
    } catch {
      // ignore
    }

    api.updateOrderStatus(orderId, "Hoàn tất", {
      receivedAt: new Date().toISOString(),
      isReviewed: false,
      isPaid: true,
    }).catch(console.error);
    showToast(`Xác nhận đã nhận hàng đơn #${orderId}! Đơn đã chuyển sang phần Đánh giá.`);
  };

  // Gửi nhận xét đánh giá đơn hàng (hỗ trợ đánh giá riêng cho từng cuốn sách khác nhau)
  const handleReviewOrder = (
    orderId: string,
    rating: number,
    comment: string,
    reviewImage?: string,
    itemReviews?: Record<string, { rating: number; comment: string; imageUrl?: string }>
  ) => {
    const targetOrder = orders.find((o) => o.id === orderId);
    const updated = orders.map((ord) => {
      if (ord.id === orderId) {
        return {
          ...ord,
          isReviewed: true,
          reviewRating: rating,
          reviewComment: comment,
          reviewImage: reviewImage || ord.reviewImage,
          itemReviews: itemReviews || ord.itemReviews,
          reviewedAt: new Date().toLocaleDateString("vi-VN"),
        };
      }
      return ord;
    });

    setOrders(updated);
    try {
      localStorage.setItem("bookstore_orders", JSON.stringify(updated));
    } catch {
      // ignore
    }

    // Phát tín hiệu Real-time BroadcastChannel
    try {
      const channel = new BroadcastChannel("bookstore_orders_sync");
      channel.postMessage({
        type: "ORDER_STATUS_UPDATED",
        orderId,
        newStatus: "Hoàn tất",
        orders: updated,
      });
      channel.close();
    } catch {
      // ignore
    }

    api.updateOrderStatus(orderId, "Hoàn tất", {
      isReviewed: true,
      reviewRating: rating,
      reviewComment: comment,
      reviewImage: reviewImage || undefined,
      itemReviews: itemReviews || undefined,
      reviewedAt: new Date().toLocaleDateString("vi-VN"),
    }).catch(console.error);

    // Tự động đồng bộ đánh giá riêng biệt cho từng tác phẩm sách trong đơn hàng lên MongoDB
    if (targetOrder && targetOrder.items && targetOrder.items.length > 0) {
      const authorName = currentUser?.name || targetOrder.customerInfo?.fullName || "Độc giả BookStore";
      const processedProductIds = new Set<string>();

      targetOrder.items.forEach((item) => {
        if (!item?.product?.id) return;
        if (processedProductIds.has(item.product.id)) return;
        processedProductIds.add(item.product.id);

        const specificReview = itemReviews ? itemReviews[item.product.id] : null;
        const prodRating = specificReview?.rating ?? rating;
        const prodComment = specificReview?.comment?.trim() || comment;
        const prodImage = specificReview?.imageUrl || reviewImage;

        api.addProductReview(item.product.id, {
          author: authorName,
          rating: prodRating,
          content: prodComment,
          imageUrl: prodImage || undefined,
          userId: currentUser?.id || targetOrder.userId,
        }).then((res) => {
          if (res && res.product) {
            // Cập nhật rating và reviewsCount ngay lập tức vào state storeProducts và products
            setProducts((prev) =>
              prev.map((p) =>
                p.id === item.product.id
                  ? { ...p, rating: res.product.rating, reviewsCount: res.product.reviewsCount }
                  : p
              )
            );
            setStoreProducts((prev) =>
              prev.map((p) =>
                p.id === item.product.id
                  ? { ...p, rating: res.product.rating, reviewsCount: res.product.reviewsCount }
                  : p
              )
            );
            // Xóa cache bộ nhớ đệm phân trang cửa hàng
            storePageCacheRef.current.clear();

            // Phát tín hiệu Real-time BroadcastChannel cập nhật số sao toàn bộ các tab và cửa sổ
            try {
              const ch = new BroadcastChannel("bookstore_reviews_sync");
              ch.postMessage({
                type: "REVIEW_UPDATED",
                productId: item.product.id,
                rating: res.product.rating,
                reviewsCount: res.product.reviewsCount
              });
              ch.close();
            } catch {}
          }
        }).catch((err) => {
          console.warn("[App] Lỗi đồng bộ review từ đơn hàng sang chi tiết sách:", err);
        });
      });
    }

    showToast(`Đã gửi đánh giá đơn #${orderId} và lưu nhận xét riêng cho từng tác phẩm thành công!`);
  };

  // Kích hoạt shipper lấy hàng sớm (phục vụ test nhanh chuyển từ Chờ lấy hàng sang Chờ giao hàng)
  const handleTriggerPickup = (orderId: string) => {
    const updated = orders.map((ord) => {
      if (ord.id === orderId) {
        return {
          ...ord,
          status: "Chờ giao hàng" as const,
        };
      }
      return ord;
    });

    setOrders(updated);
    try {
      localStorage.setItem("bookstore_orders", JSON.stringify(updated));
    } catch {
      // ignore
    }

    // Phát tín hiệu Real-time BroadcastChannel
    try {
      const channel = new BroadcastChannel("bookstore_orders_sync");
      channel.postMessage({
        type: "ORDER_STATUS_UPDATED",
        orderId,
        newStatus: "Chờ giao hàng",
        orders: updated,
      });
      channel.close();
    } catch {
      // ignore
    }

    api.updateOrderStatus(orderId, "Chờ giao hàng").catch(console.error);
    showToast(`Shipper đã lấy gói sách #${orderId}! Đã chuyển sang Chờ giao hàng.`);
  };

  // Điều hướng chuyển trang Đơn Hàng kèm theo Tab cụ thể (Chờ xác nhận, Chờ lấy hàng, Chờ giao hàng, Đánh giá)
  const handleNavigateToOrders = (tabKey: OrderTabKey = "all") => {
    setOrdersTabSelection(tabKey);
    switchTab("orders");
    refreshOrders();
  };

  // Xử lý chuyển đổi phương thức thanh toán cho đơn hàng
  const handleSwitchPaymentMethod = async (newMethod: PaymentMethodChoice) => {
    if (!switchMethodOrder) return;
    const targetOrder = switchMethodOrder;
    setSwitchMethodOrder(null);

    if (newMethod === "cod") {
      // Chuyển sang COD: Cập nhật hình thức COD và chưa thanh toán
      const updatedOrders = orders.map((o) =>
        o.id === targetOrder.id ? { ...o, paymentMethod: "cod", isPaid: false } : o
      );
      setOrders(updatedOrders);
      try {
        localStorage.setItem("bookstore_orders", JSON.stringify(updatedOrders));
      } catch {}

      try {
        await api.updateOrderStatus(targetOrder.id, targetOrder.status, {
          paymentMethod: "cod",
          isPaid: false,
        });
      } catch (err) {
        console.error("Lỗi khi cập nhật COD lên server:", err);
      }

      try {
        const channel = new BroadcastChannel("bookstore_orders_sync");
        channel.postMessage({
          type: "ORDER_STATUS_UPDATED",
          orderId: targetOrder.id,
          status: targetOrder.status,
          orders: updatedOrders,
        });
        channel.close();
      } catch {}

      showToast(`Đã chuyển đơn #${targetOrder.id} sang phương thức Thu tiền khi nhận (COD)!`);
      refreshOrders(orders.length > 0);
    } else if (newMethod === "banking") {
      setCurrentOrderId(targetOrder.id);
      setPaymentOrderTotal(targetOrder.totalAmount);
      setIsPaymentQROpen(true);
    } else if (newMethod === "vnpay" || newMethod === "momo") {
      setCurrentOrderId(targetOrder.id);
      setPaymentOrderTotal(targetOrder.totalAmount);
      setSimulatorMethod(newMethod);
      setIsPaymentSimulatorOpen(true);
    }
  };

  const handleDeleteOrder = (orderId: string) => {
    api.deleteOrder(orderId)
      .then(() => {
        storePageCacheRef.current.clear();
        fetchStoreProducts(currentPage, itemsPerPage, true, true);
        broadcastProductsSync();
      })
      .catch(console.error);
    const updated = orders.filter((ord) => ord.id !== orderId);
    setOrders(updated);
    showToast(`Đã xóa đơn hàng #${orderId}!`);
  };

  // User Management Handlers (Admin CRUD)
  const handleAddUser = async (newUser: UserAccount) => {
    try {
      const res = await api.createUser(newUser);
      if (res && res.error) {
        alert(res.error);
        showToast(res.error);
        return;
      }
      if (res && res.message && (res.message.includes("đã tồn tại") || res.message.includes("Lỗi"))) {
        alert(res.message);
        showToast(res.message);
        return;
      }
      const created = res && res.user ? { ...newUser, ...res.user } : newUser;
      const updated = [created, ...users];
      setUsers(updated);
      showToast(`Đã tạo tài khoản "${created.name}" thành công!`);
    } catch (err: any) {
      alert("Lỗi khi tạo tài khoản: " + (err.message || "Không thể kết nối máy chủ"));
    }
  };

  const handleUpdateUser = (updatedUser: UserAccount) => {
    api.updateUser(updatedUser.id, updatedUser).catch(console.error);
    const updated = users.map((u) => (u.id === updatedUser.id ? updatedUser : u));
    setUsers(updated);
    showToast(`Đã cập nhật tài khoản "${updatedUser.name}"!`);
  };

  const handleDeleteUser = (userId: string) => {
    api.deleteUser(userId).catch(console.error);
    const target = users.find((u) => u.id === userId);
    const updated = users.filter((u) => u.id !== userId);
    setUsers(updated);
    showToast(`Đã xóa tài khoản "${target ? target.name : userId}"!`);
  };

  const handleToggleLockUser = (userId: string) => {
    const target = users.find((u) => u.id === userId);
    if (target) {
      const nextStatus: "active" | "locked" = target.status === "active" ? "locked" : "active";
      api.toggleUserStatus(userId, nextStatus).catch(console.error);
    }
    const updated = users.map((u) => {
      if (u.id === userId) {
        const nextStatus: "active" | "locked" = u.status === "active" ? "locked" : "active";
        showToast(
          nextStatus === "locked"
            ? `Đã khóa tài khoản "${u.name}"!`
            : `Đã mở khóa tài khoản "${u.name}"!`
        );
        return { ...u, status: nextStatus };
      }
      return u;
    });
    setUsers(updated);
  };

  const handleResetDefaultUsers = () => {
    api.getUsers({ page: 1, limit: 50 }).then((res) => {
      if (res && res.source === "mongodb" && res.data) setUsers(res.data);
    });
    showToast("Đã đồng bộ lại danh sách người dùng từ MongoDB!");
  };

  // Admin Login Handlers - Xác thực qua Backend API & kiểm tra vai trò admin/staff
  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminLoginError(null);
    const u = adminUsername.trim();
    const p = adminPassword.trim();

    if (!u || !p) {
      setAdminLoginError("Vui lòng nhập đầy đủ Email/Tài khoản và Mật khẩu!");
      return;
    }

    try {
      const loginIdentifier = u.toLowerCase() === "admin" ? "admin@bookstore.vn" : u;
      const res = await api.login(loginIdentifier, p);
      if (res.user.role !== "admin" && res.user.role !== "staff") {
        clearAuthTokens();
        setAdminLoginError(
          "Tài khoản này là 'Khách Hàng', không có quyền truy cập Cổng Quản Trị!"
        );
        return;
      }

      applyLoggedInUser(res.user);
      setAdminPassword("");
      showToast(`Đăng nhập Quản trị thành công! Xin chào ${res.user.name}`);
    } catch (err: any) {
      setAdminLoginError(
        err?.message || "Tài khoản hoặc mật khẩu không chính xác! Vui lòng kiểm tra lại."
      );
    }
  };

  const handleAdminLogout = () => {
    clearAuthSessionState();
    setIsUserMenuOpen(false);
    // Tự động điều hướng ra trang chủ khi đăng xuất khỏi Admin
    switchTab("products");
    showToast("Đã đăng xuất khỏi trang quản trị và quay về trang chủ!");
  };

  // NẾU ĐANG Ở TRANG /admin: HIỂN THỊ GIAO DIỆN ADMIN RIÊNG BIỆT (BẢO VỆ BẰNG JWT ADMIN/STAFF)
  if (activeTab === "admin") {
    const hasAdminAccess =
      isAdminLoggedIn &&
      Boolean(getAuthToken()) &&
      (currentUser?.role === "admin" || currentUser?.role === "staff");

    if (!hasAdminAccess) {
      return (
        <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4 font-sans">
          {renderToastNotification()}

          <div className="bg-white rounded-3xl max-w-md w-full p-7 sm:p-8 shadow-lg border border-slate-200 space-y-6">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-blue-600 text-white flex items-center justify-center mx-auto shadow-lg">
                <ShieldCheck className="w-8 h-8" />
              </div>
              <h2 className="text-xl font-black text-slate-900">BookStore Admin Console</h2>
              <p className="text-xs text-slate-500">
                Đăng nhập tài khoản Quản trị viên hoặc Nhân viên để truy cập bảng điều khiển hệ thống.
              </p>
            </div>

            {adminLoginError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-600 flex items-start space-x-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
                <span className="font-semibold">{adminLoginError}</span>
              </div>
            )}

            <form onSubmit={handleAdminLogin} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">
                  Email hoặc Tên đăng nhập
                </label>
                <input
                  type="text"
                  required
                  value={adminUsername}
                  onChange={(e) => setAdminUsername(e.target.value)}
                  placeholder="Nhập email hoặc tên tài khoản"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1.5">Mật khẩu</label>
                <div className="relative">
                  <input
                    type={adminShowPassword ? "text" : "password"}
                    required
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 pr-10 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setAdminShowPassword(!adminShowPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-600"
                  >
                    {adminShowPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold shadow-md transition-all flex items-center justify-center space-x-2"
              >
                <LogIn className="w-4 h-4" />
                <span>Đăng Nhập Trang Quản Trị</span>
              </button>
            </form>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <button
                type="button"
                onClick={() => switchTab("products")}
                className="font-bold text-slate-600 hover:text-blue-600 flex items-center space-x-1"
              >
                <ArrowRight className="w-3.5 h-3.5 rotate-180" />
                <span>Về Cửa Hàng</span>
              </button>
              <span className="font-mono text-slate-500">Bảo Mật Nội Bộ &bull; /admin</span>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-slate-100 text-slate-900 font-sans flex flex-col justify-between">
        {/* Toast Notification - Hiển thị rõ nét, dễ đọc ở góc dưới bên phải */}
        {renderToastNotification()}

        {/* Giao diện Trang Quản Trị Độc Lập */}
        <div className="min-h-screen flex flex-col justify-between">

            {/* Header riêng của Admin - Co giãn chống tràn mép trên mobile 375x812 */}
            <header className="bg-slate-900 text-white px-3.5 sm:px-6 py-3 sm:py-4 shadow-md sticky top-0 z-40 flex items-center justify-between border-b border-slate-800 gap-2">

              <div className="flex items-center space-x-2 sm:space-x-3 min-w-0">
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-blue-600 flex items-center justify-center text-white font-black text-lg sm:text-xl shadow-md shrink-0">
                  B
                </div>
                <div className="min-w-0">
                  <h1 className="text-sm sm:text-lg font-black tracking-tight leading-tight flex items-center space-x-1.5 sm:space-x-2.5">
                    <span className="shrink-0">BookStore Admin</span>
                    <span className="hidden md:inline text-xs font-semibold text-blue-400 uppercase tracking-wider truncate">
                      &bull; Quản Trị Nhà Sách
                    </span>
                  </h1>
                  <p className="hidden sm:block text-xs text-slate-300 font-medium mt-0.5 truncate">Trang quản trị nội bộ nhà sách &bull; /admin</p>
                </div>
              </div>

              <div className="flex items-center space-x-1.5 sm:space-x-3 shrink-0">
                <button
                  type="button"
                  onClick={() => switchTab("products")}
                  className="flex items-center space-x-1 sm:space-x-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap"
                  title="Quay lại giao diện cửa hàng"
                >
                  <ArrowRight className="w-3.5 h-3.5 rotate-180 shrink-0" />
                  <span className="hidden sm:inline">Về Cửa Hàng</span>
                  <span className="sm:hidden">Cửa hàng</span>
                </button>

                <button
                  type="button"
                  onClick={handleAdminLogout}
                  className="flex items-center space-x-1 sm:space-x-1.5 bg-red-600/20 hover:bg-red-600/30 text-red-400 border border-red-500/30 px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap"
                  title="Đăng xuất khỏi tài khoản quản trị"
                >
                  <LogOut className="w-3.5 h-3.5 shrink-0" />
                  <span>Đăng xuất</span>
                </button>
              </div>

            </header>

            {/* Nội dung AdminPanel với React.Suspense */}
            <main className="max-w-7xl mx-auto w-full px-3 sm:px-6 lg:px-8 py-6 sm:py-8 flex-1">
              <React.Suspense fallback={<SuspenseFallback />}>
                <AdminPanel

                products={products}

                onAddProduct={handleAddProduct}

                onUpdateProduct={handleUpdateProduct}

                onDeleteProduct={handleDeleteProduct}

                onResetDefaultProducts={handleResetDefaultProducts}

                orders={orders}

                onUpdateOrderStatus={handleUpdateOrderStatus}

                onDeleteOrder={handleDeleteOrder}

                onSwitchToStore={() => switchTab("products")}

                onAdminLogout={handleAdminLogout}

                users={users}

                onAddUser={handleAddUser}

                onUpdateUser={handleUpdateUser}

                onDeleteUser={handleDeleteUser}

                onToggleLockUser={handleToggleLockUser}

                onResetDefaultUsers={handleResetDefaultUsers}

              />
              </React.Suspense>

            </main>



            {/* Footer riêng của Admin */}

            <footer className="bg-slate-900 border-t border-slate-800 text-slate-300 font-medium text-xs py-4 px-6 text-center">

              BookStore Admin Console &bull; Quản lý sách &amp; đơn hàng nội bộ

            </footer>

          </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col justify-between">
      <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-6">
        {/* Toast Notification - Hiển thị rõ nét, dễ đọc ở góc dưới bên phải không che header */}
        {renderToastNotification()}

          {/* Main Header / Store Navigation - Dính mượt mà trên cùng (Sticky Top-0) */}
          <header className="bg-white/95 backdrop-blur-md rounded-2xl p-2.5 sm:p-3.5 border border-slate-200/90 shadow-md shadow-slate-200/50 sticky top-0 z-40 transition-all">
            <div className="flex items-center justify-between gap-2 sm:gap-3">
              {/* Logo Thương Hiệu BookStore */}
              <div
                onClick={() => switchTab("products")}
                className="flex items-center space-x-2 sm:space-x-3 cursor-pointer group shrink-0"
              >
                <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl sm:rounded-2xl bg-blue-600 flex items-center justify-center text-white shadow-sm transition-transform shrink-0">
                  <BookOpen className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
                </div>
                <div>
                  <h1 className="text-lg sm:text-2xl font-black text-slate-900 tracking-tight leading-none">
                    <span className="text-blue-600">Book</span><span>Store</span>
                  </h1>
                  <p className="hidden sm:block text-xs text-slate-500 font-medium leading-none mt-0.5">
                    Nhà Sách Tri Thức
                  </p>
                </div>
              </div>

              {/* Thanh Điều Hướng Desktop (Dùng thẻ <a> ngữ nghĩa SEO & a11y) */}
              <nav className="hidden lg:flex items-center space-x-1 bg-slate-100/90 p-1.5 rounded-2xl border border-slate-200/60 text-xs font-bold shrink-0">
                <a
                  href="/"
                  onClick={(e) => {
                    e.preventDefault();
                    switchTab("products");
                  }}
                  className={`px-3 py-2 rounded-xl transition-all whitespace-nowrap flex items-center space-x-1.5 ${
                    activeTab === "products"
                      ? "bg-white text-blue-700 shadow-sm shadow-slate-200"
                      : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
                  }`}
                >
                  <span>📚</span>
                  <span>Sản Phẩm</span>
                </a>

                {/* Nút Đơn Hàng Của Tôi TRỰC TIẾP TRÊN THANH MENU */}
                <a
                  href="/orders"
                  onClick={(e) => {
                    e.preventDefault();
                    switchTab("orders");
                  }}
                  className={`px-3 py-2 rounded-xl transition-all whitespace-nowrap flex items-center space-x-1.5 ${
                    activeTab === "orders"
                      ? "bg-white text-blue-700 shadow-sm shadow-slate-200"
                      : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
                  }`}
                >
                  <span>📦</span>
                  <span>Đơn Hàng</span>
                  {currentUser && userScopedOrders.length > 0 && (
                    <span
                      className={`text-xs px-1.5 py-0.2 rounded-full font-black ${
                        activeTab === "orders"
                          ? "bg-blue-100 text-blue-700"
                          : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {userScopedOrders.length}
                    </span>
                  )}
                </a>

                <a
                  href="/about"
                  onClick={(e) => {
                    e.preventDefault();
                    switchTab("about");
                  }}
                  className={`px-3 py-2 rounded-xl transition-all whitespace-nowrap flex items-center space-x-1.5 ${
                    activeTab === "about"
                      ? "bg-white text-blue-700 shadow-sm shadow-slate-200"
                      : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
                  }`}
                >
                  <span>🏛️</span>
                  <span>Giới Thiệu</span>
                </a>

                <a
                  href="/contact"
                  onClick={(e) => {
                    e.preventDefault();
                    switchTab("contact");
                  }}
                  className={`px-3 py-2 rounded-xl transition-all whitespace-nowrap flex items-center space-x-1.5 ${
                    activeTab === "contact"
                      ? "bg-white text-blue-700 shadow-sm shadow-slate-200"
                      : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
                  }`}
                >
                  <span>📞</span>
                  <span>Liên Hệ</span>
                </a>
              </nav>

              {/* Khối Tiện Ích Khách Hàng (Giỏ Hàng, Tài Khoản) - Gọn gàng và thoáng đãng */}
              <div className="flex items-center space-x-1 sm:space-x-2 shrink-0">
                {/* Nút Giỏ Hàng */}
                <a
                  href="/cart"
                  onClick={(e) => {
                    e.preventDefault();
                    setIsNotificationOpen(false);
                    setIsUserMenuOpen(false);
                    setIsMobileNavOpen(false);
                    switchTab("cart");
                  }}
                  className={`relative flex items-center space-x-1 sm:space-x-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl font-bold text-xs shadow-md transition-all whitespace-nowrap shrink-0 hover:scale-[1.02] ${
                    activeTab === "cart"
                      ? "bg-slate-900 text-white shadow-slate-900/20"
                      : "bg-blue-600 hover:bg-blue-700 text-white"
                  }`}
                  title="Xem giỏ hàng"
                  aria-label={`Giỏ hàng có ${totalItemsCount} sản phẩm`}
                >
                  <ShoppingCart className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Giỏ hàng</span>
                  <span
                    className={`text-xs font-black px-1.5 py-0.5 rounded-full ${
                      activeTab === "cart"
                        ? "bg-amber-400 text-slate-900"
                        : "bg-white text-blue-700"
                    }`}
                  >
                    {totalItemsCount}
                  </span>
                </a>

                {/* Nút Chuông Thông Báo */}
                <div className="relative" data-popover>
                  <button
                    onClick={() => {
                      setIsNotificationOpen((prev) => !prev);
                      setIsUserMenuOpen(false);
                      setIsMobileNavOpen(false);
                    }}
                    className={`relative p-1.5 sm:px-2.5 sm:py-2 rounded-xl font-bold text-xs transition-all flex items-center space-x-1 shrink-0 hover:scale-[1.02] border ${
                      isNotificationOpen || activeTab === "notifications"
                        ? "bg-blue-50 text-blue-700 border-blue-300 shadow-sm"
                        : "bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200"
                    }`}
                    title="Thông báo"
                    aria-label="Thông báo người dùng"
                  >
                    <Bell className="w-4 h-4 shrink-0" />
                    {unreadNotificationsCount > 0 && (
                      <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-red-600 text-white text-xs font-bold rounded-full flex items-center justify-center shadow-sm">
                        {unreadNotificationsCount > 9 ? "9+" : unreadNotificationsCount}
                      </span>
                    )}
                  </button>

                  {/* Menu Xem Nhanh Thông Báo (Dropdown) */}
                  <NotificationDropdown
                    isOpen={isNotificationOpen}
                    onClose={() => setIsNotificationOpen(false)}
                    notifications={notifications}
                    unreadCount={unreadNotificationsCount}
                    currentUser={currentUser}
                    onMarkAsRead={handleMarkNotificationAsRead}
                    onMarkAllAsRead={handleMarkAllNotificationsAsRead}
                    onSelectNotification={(item) => {
                      setIsNotificationOpen(false);
                      if (item.type === "order") {
                        switchTab("orders");
                      } else if (item.type === "coupon") {
                        switchTab("products");
                      } else {
                        switchTab("notifications");
                      }
                    }}
                    onViewAll={() => {
                      setIsNotificationOpen(false);
                      switchTab("notifications");
                    }}
                  />
                </div>

                {/* Khối Tài Khoản User */}
                {currentUser ? (
                  <div className="relative" data-popover>
                    <button
                      onClick={() => {
                        setIsUserMenuOpen((prev) => !prev);
                        setIsNotificationOpen(false);
                        setIsMobileNavOpen(false);
                      }}
                      className="flex items-center space-x-1.5 sm:space-x-2 bg-slate-100 hover:bg-slate-200 px-2 sm:px-3 py-1.5 rounded-xl text-xs font-bold text-slate-800 transition-colors whitespace-nowrap shrink-0 border border-slate-200 shadow-xs"
                      title={currentUser.name}
                      aria-label="Tài khoản cá nhân"
                    >
                      <img
                        src={currentUser.avatarUrl || DEFAULT_AVATAR}
                        alt={currentUser.name}
                        onError={(e) => {
                          (e.target as HTMLImageElement).src = DEFAULT_AVATAR;
                        }}
                        className="w-6 h-6 sm:w-7 sm:h-7 rounded-full object-cover border border-slate-200 shrink-0"
                      />
                      <span className="hidden sm:inline max-w-[110px] xl:max-w-[160px] truncate">
                        {currentUser.role === "admin" ? "Quản Trị Viên" : currentUser.name}
                      </span>
                      {currentUser.role === "admin" && (
                        <span className="hidden xl:inline text-xs bg-purple-100 text-purple-700 px-1.5 py-0.2 rounded font-bold border border-purple-200 uppercase">
                          Admin
                        </span>
                      )}
                      <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    </button>

                    {/* Dropdown Menu người dùng */}
                    {isUserMenuOpen && (
                      <div className="absolute right-0 mt-2 w-56 bg-white rounded-2xl shadow-md border border-slate-200 p-2 z-50 animate-in fade-in zoom-in-95">
                        <div className="px-3 py-2 border-b border-slate-100 flex items-center space-x-2.5">
                          <img
                            src={currentUser.avatarUrl || DEFAULT_AVATAR}
                            alt={currentUser.name}
                            onError={(e) => {
                              (e.target as HTMLImageElement).src = DEFAULT_AVATAR;
                            }}
                            className="w-9 h-9 rounded-full object-cover border border-slate-200 shrink-0"
                          />
                          <div className="overflow-hidden">
                            <p className="text-xs font-bold text-slate-900 truncate">{currentUser.name}</p>
                            <p className="text-xs text-slate-500 truncate">{currentUser.email}</p>
                          </div>
                        </div>
                        <div className="py-1">
                          {/* Nút Hồ Sơ Của Tôi */}
                          <button
                            onClick={() => {
                              setIsUserMenuOpen(false);
                              switchTab("profile");
                            }}
                            className={`w-full px-3 py-2 text-xs rounded-xl flex items-center space-x-2 font-bold transition-colors ${
                              activeTab === "profile"
                                ? "bg-blue-50 text-blue-700"
                                : "text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <User className="w-4 h-4 text-blue-600" />
                            <span>Hồ Sơ Của Tôi</span>
                          </button>

                          {/* Nút Đơn Hàng Của Tôi */}
                          <button
                            onClick={() => {
                              setIsUserMenuOpen(false);
                              switchTab("orders");
                            }}
                            className={`w-full px-3 py-2 text-xs rounded-xl flex items-center space-x-2 font-medium transition-colors ${
                              activeTab === "orders"
                                ? "bg-blue-50 text-blue-700 font-bold"
                                : "text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <Package className="w-4 h-4 text-indigo-600" />
                            <span>Đơn hàng của tôi ({userScopedOrders.length})</span>
                          </button>

                          {/* Nút Thông Báo Của Tôi */}
                          <button
                            onClick={() => {
                              setIsUserMenuOpen(false);
                              switchTab("notifications");
                            }}
                            className={`w-full px-3 py-2 text-xs rounded-xl flex items-center justify-between font-medium transition-colors ${
                              activeTab === "notifications"
                                ? "bg-blue-50 text-blue-700 font-bold"
                                : "text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <div className="flex items-center space-x-2">
                              <Bell className="w-4 h-4 text-blue-600" />
                              <span>Thông báo</span>
                            </div>
                            {unreadNotificationsCount > 0 && (
                              <span className="text-xs bg-rose-500 text-white font-black px-1.5 py-0.2 rounded-full">
                                {unreadNotificationsCount}
                              </span>
                            )}
                          </button>

                          {/* Nút Vào Trang Quản Trị Hệ Thống (CHỈ hiển thị cho tài khoản Quản trị, KHÔNG hiện cho user thường) */}
                          {(currentUser.role === "admin" || currentUser.role === "staff") && (
                            <button
                              onClick={() => {
                                setIsUserMenuOpen(false);
                                switchTab("admin");
                              }}
                              className="w-full px-3 py-2 text-xs text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-xl flex items-center justify-between font-bold transition-colors mt-1"
                            >
                              <div className="flex items-center space-x-2">
                                <ShieldCheck className="w-4 h-4 text-purple-600" />
                                <span>Trang Quản Trị (Admin)</span>
                              </div>
                              <span className="text-xs bg-purple-600 text-white px-1.5 py-0.2 rounded font-black">
                                ADMIN
                              </span>
                            </button>
                          )}
                        </div>
                        <div className="border-t border-slate-100 pt-1">
                          <button
                            onClick={handleLogout}
                            className="w-full px-3 py-2 text-xs text-red-600 hover:bg-red-50 rounded-xl flex items-center space-x-2 font-bold transition-colors"
                          >
                            <LogOut className="w-4 h-4" />
                            <span>Đăng xuất</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center space-x-1 sm:space-x-1.5 shrink-0">
                    <button
                      onClick={() => {
                        setAuthTab("login");
                        setIsAuthModalOpen(true);
                      }}
                      className="flex items-center space-x-1.5 px-3 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors whitespace-nowrap cursor-pointer shadow-xs"
                      aria-label="Đăng nhập tài khoản"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>Đăng nhập</span>
                    </button>
                  </div>
                )}

                {/* Nút Hamburger bật/tắt Menu Mobile */}
                <button
                  onClick={() => setIsMobileNavOpen(!isMobileNavOpen)}
                  className="lg:hidden p-1.5 sm:p-2 text-slate-700 hover:bg-slate-100 rounded-xl transition-colors shrink-0"
                  title="Mở menu điều hướng"
                  aria-label="Mở menu điều hướng mobile"
                >
                  {isMobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
                </button>
              </div>
            </div>

            {/* Menu Điều Hướng Rút Gọn Trên Mobile / Tablet */}
            {isMobileNavOpen && (
              <div className="lg:hidden pt-3 mt-3 border-t border-slate-100 flex flex-col space-y-1.5 animate-in fade-in slide-in-from-top-2">
                {/* Nút Admin trong Mobile Menu (Chỉ hiển thị cho tài khoản Quản trị) */}
                {(currentUser?.role === "admin" || currentUser?.role === "staff") && (
                  <button
                    onClick={() => {
                      setIsMobileNavOpen(false);
                      switchTab("admin");
                    }}
                    className="px-4 py-2.5 rounded-xl text-xs font-bold text-left flex items-center justify-between bg-purple-50 text-purple-700 border border-purple-200 transition-all"
                  >
                    <div className="flex items-center space-x-2">
                      <ShieldCheck className="w-4 h-4 text-purple-600" />
                      <span>Trang Quản Trị Hệ Thống (Admin)</span>
                    </div>
                    <span className="text-xs bg-purple-600 text-white px-2 py-0.5 rounded font-black">
                      ADMIN
                    </span>
                  </button>
                )}

                <button
                  onClick={() => switchTab("products")}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold text-left flex items-center space-x-2 transition-all ${
                    activeTab === "products"
                      ? "bg-blue-50 text-blue-700"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span>📚</span>
                  <span>Sách &amp; Tác Phẩm Bestseller</span>
                </button>

                <button
                  onClick={() => switchTab("orders")}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold text-left flex items-center justify-between transition-all ${
                    activeTab === "orders"
                      ? "bg-blue-50 text-blue-700"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center space-x-2">
                    <span>📦</span>
                    <span>Đơn Hàng Của Tôi</span>
                  </div>
                  {currentUser && userScopedOrders.length > 0 && (
                    <span className="bg-blue-100 text-blue-700 text-xs font-black px-2 py-0.5 rounded-full">
                      {userScopedOrders.length}
                    </span>
                  )}
                </button>

                <button
                  onClick={() => switchTab("notifications")}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold text-left flex items-center justify-between transition-all ${
                    activeTab === "notifications"
                      ? "bg-blue-50 text-blue-700"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center space-x-2">
                    <span>🔔</span>
                    <span>Thông Báo Của Tôi</span>
                  </div>
                  {unreadNotificationsCount > 0 && (
                    <span className="bg-rose-500 text-white text-xs font-black px-2 py-0.5 rounded-full">
                      {unreadNotificationsCount}
                    </span>
                  )}
                </button>

                <button
                  onClick={() => switchTab("profile")}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold text-left flex items-center space-x-2 transition-all ${
                    activeTab === "profile"
                      ? "bg-blue-50 text-blue-700"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span>👤</span>
                  <span>Hồ Sơ Cá Nhân &amp; Tài Khoản</span>
                </button>

                <button
                  onClick={() => switchTab("about")}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold text-left flex items-center space-x-2 transition-all ${
                    activeTab === "about"
                      ? "bg-blue-50 text-blue-700"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span>🏛️</span>
                  <span>Giới Thiệu Nhà Sách BookStore</span>
                </button>

                <button
                  onClick={() => switchTab("contact")}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold text-left flex items-center space-x-2 transition-all ${
                    activeTab === "contact"
                      ? "bg-blue-50 text-blue-700"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span>📞</span>
                  <span>Liên Hệ &amp; Hỗ Trợ Độc Giả</span>
                </button>

                <button
                  onClick={() => switchTab("terms")}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold text-left flex items-center space-x-2 transition-all ${
                    activeTab === "terms"
                      ? "bg-blue-50 text-blue-700"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span>📜</span>
                  <span>Điều Khoản Sử Dụng</span>
                </button>

                <button
                  onClick={() => switchTab("privacy")}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold text-left flex items-center space-x-2 transition-all ${
                    activeTab === "privacy"
                      ? "bg-blue-50 text-blue-700"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span>🔒</span>
                  <span>Chính Sách Bảo Mật</span>
                </button>
              </div>
            )}
          </header>

        {/* TAB 1: SẢN PHẨM (PRODUCTS) */}
        {activeTab === "products" && (
          selectedProduct ? (
            <React.Suspense fallback={<SuspenseFallback />}>
              <ProductDetailPage
                product={selectedProduct}
                allProducts={products}
                onAddToCart={addToCart}
                onBuyNow={handleBuyNow}
                onBack={handleBackToProducts}
                onSelectRelatedProduct={handleSelectProduct}
                onToggleWishlist={handleToggleWishlist}
                isWishlisted={wishlist.some((w) => w.id === selectedProduct?.id)}
                currentUser={currentUser}
                userOrders={userScopedOrders}
              />
            </React.Suspense>
          ) : (
            <div className="space-y-8 animate-in fade-in duration-200">
            {/* Hero Banner 2 Cột Hiện Đại Với Mockup Sách 3D */}
            <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-950 text-white p-6 sm:p-12 shadow-lg border border-blue-900/40">
              <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
                {/* Cột Trái: Tiêu Đề, Mô Tả & Kêu Gọi Hành Động */}
                <div className="lg:col-span-7 space-y-6">
                  {/* Tiêu đề Typography lớn */}
                  <h1 className="text-3xl sm:text-5xl font-black tracking-tight leading-tight text-white">
                    Khám Phá Thế Giới Tri Thức <br className="hidden sm:inline" />
                    <span className="text-amber-300 font-bold">
                      Qua Từng Trang Sách
                    </span>
                  </h1>

                  <p className="text-slate-300 text-sm sm:text-base leading-relaxed max-w-prose">
                    Hàng ngàn tựa sách Bestseller văn học, kinh tế, công nghệ và kỹ năng sống chính hãng với ưu đãi đặc biệt đến 25% cùng quà tặng bookmark độc quyền và dịch vụ bọc sách miễn phí.
                  </p>

                  {/* Nút hành động & Mã voucher */}
                  <div className="pt-2 flex flex-wrap items-center gap-3">
                    <button
                      onClick={() => {
                        const el = document.getElementById("product-grid");
                        el?.scrollIntoView({ behavior: "smooth" });
                      }}
                      className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white px-6 py-3.5 rounded-2xl font-black text-sm shadow-md transition-all transform hover:-translate-y-0.5 flex items-center space-x-2"
                    >
                      <span>Khám phá tủ sách ngay</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <div className="flex items-center gap-2 bg-white/10 backdrop-blur-md px-4 py-2.5 rounded-2xl border border-white/15 text-xs text-slate-200">
                      <Tag className="w-4 h-4 text-amber-300 shrink-0" />
                      <span>
                        Mã ưu đãi: <strong className="text-white font-mono font-bold tracking-wide">FREESHIP</strong> (Mọi đơn) / <strong className="text-white font-mono font-bold tracking-wide">BOOKWORM10</strong> (-10%)
                      </span>
                    </div>
                  </div>

                  {/* Chỉ số uy tín (Social Proof) - Tích hợp điểm đánh giá 4.8/5 hài hòa cùng các tiêu chí uy tín */}
                  <div className="pt-4 flex flex-wrap items-center gap-4 sm:gap-6 text-xs text-slate-300 border-t border-white/10">
                    <div className="flex items-center space-x-1.5 bg-amber-400/15 border border-amber-400/30 px-2.5 py-1 rounded-xl text-amber-300 font-bold shadow-xs">
                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                      <span>{siteAverageRating.toFixed(1)}/5 Đánh Giá</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>
                      <span className="font-bold text-white">18+</span> <span>Tựa Bestseller</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Check className="w-3.5 h-3.5 text-blue-400" />
                      <span className="font-bold text-white">100%</span> <span>Sách Chuẩn NXB</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Truck className="w-3.5 h-3.5 text-amber-400" />
                      <span className="font-bold text-white">Mã FREESHIP</span> <span>Mọi Đơn Hàng</span>
                    </div>
                  </div>
                </div>

                {/* Cột Phải: Mockup Bìa Sách 3D Xếp Lớp (Tactile Book Mockup) */}
                <div className="lg:col-span-5 relative hidden lg:flex items-center justify-center min-h-[360px]">
                  {/* Bìa Sách Phụ Trái: Đắc Nhân Tâm */}
                  <div className="absolute -left-2 top-8 w-40 aspect-[3/4] rounded-2xl overflow-hidden shadow-lg border border-white/20 -rotate-12 hover:rotate-0 transition-all duration-300 bg-slate-900 group/bk1 cursor-pointer">
                    <img
                      src="https://images.unsplash.com/photo-1544947950-fa07a98d237f?w=600&auto=format&fit=crop&q=80"
                      alt="Đắc Nhân Tâm"
                      onError={(e) => {
                        (e.target as HTMLImageElement).src = DEFAULT_BOOK_COVER;
                      }}
                      className="w-full h-full object-cover group-hover/bk1:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/40 via-black/10 to-transparent pointer-events-none" />
                  </div>

                  {/* Bìa Sách Phụ Phải: Cây Cam Ngọt Của Tôi */}
                  <div className="absolute -right-2 top-10 w-40 aspect-[3/4] rounded-2xl overflow-hidden shadow-lg border border-white/20 rotate-12 hover:rotate-0 transition-all duration-300 bg-slate-900 group/bk2 cursor-pointer">
                    <img
                      src="https://images.unsplash.com/photo-1512820790803-83ca734da794?w=600&auto=format&fit=crop&q=80"
                      alt="Cây Cam Ngọt Của Tôi"
                      onError={(e) => {
                        (e.target as HTMLImageElement).src = DEFAULT_BOOK_COVER;
                      }}
                      className="w-full h-full object-cover group-hover/bk2:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/40 via-black/10 to-transparent pointer-events-none" />
                  </div>

                  {/* Bìa Sách Chính Trung Tâm: Nhà Giả Kim */}
                  <div className="relative z-10 w-48 aspect-[3/4] rounded-2xl overflow-hidden shadow-lg shadow-black/50 border-2 border-white/40  transition-all duration-300 bg-slate-900 group/bk3 cursor-pointer">
                    <img
                      src="https://images.unsplash.com/photo-1543002588-bfa74002ed7e?w=600&auto=format&fit=crop&q=80"
                      alt="Nhà Giả Kim"
                      onError={(e) => {
                        (e.target as HTMLImageElement).src = DEFAULT_BOOK_COVER;
                      }}
                      className="w-full h-full object-cover group-hover/bk3:scale-105 transition-transform duration-300"
                    />
                    {/* Hiệu ứng gáy sách 3D */}
                    <div className="absolute inset-y-0 left-0 w-4 bg-gradient-to-r from-black/50 via-black/15 to-transparent pointer-events-none" />
                    <div className="absolute bottom-2.5 left-2.5 right-2.5 bg-black/70 backdrop-blur-md rounded-xl p-2 text-center text-white border border-white/10">
                      <span className="block text-xs font-black uppercase tracking-wider text-amber-300">Nhà Giả Kim</span>
                      <span className="block text-xs text-slate-300">Paulo Coelho</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Value Proposition Features - Bố cục co giãn mượt mà trên mobile 375px */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center space-x-3.5 hover:shadow-md transition-shadow">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-bold text-xs sm:text-sm text-slate-800">Miễn Phí Giao Sách</h2>
                  <p className="text-xs text-slate-500">Áp mã FREESHIP mọi đơn hàng</p>
                </div>
              </div>

              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center space-x-3.5 hover:shadow-md transition-shadow">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-bold text-xs sm:text-sm text-slate-800">100% Sách Thật</h2>
                  <p className="text-xs text-slate-500">Chuẩn NXB &amp; Bọc sách free</p>
                </div>
              </div>

              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center space-x-3.5 hover:shadow-md transition-shadow">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-bold text-xs sm:text-sm text-slate-800">Đổi Trả Sách 7 Ngày</h2>
                  <p className="text-xs text-slate-500">Lỗi in ấn đổi mới 100%</p>
                </div>
              </div>

              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center space-x-3.5 hover:shadow-md transition-shadow">
                <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                  <Headphones className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-bold text-xs sm:text-sm text-slate-800">Tư Vấn Đọc Sách</h2>
                  <p className="text-xs text-slate-500">Đội ngũ thủ thư hỗ trợ 24/7</p>
                </div>
              </div>
            </section>

            {/* Filter & Sorting Controls */}
            <section id="product-grid" className="space-y-4">
              <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3.5">
                {/* Cụm Bộ Lọc: Thể Loại Sách */}
                <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
                  {/* Drop List Danh Mục Sách Tinh Gọn */}
                  <div className="flex items-center space-x-2 w-full sm:w-auto">
                    <span className="text-xs font-bold text-slate-600 shrink-0 flex items-center space-x-1">
                      <span>📚</span>
                      <span>Thể loại:</span>
                    </span>
                    <div className="relative w-full sm:w-56">
                      <select
                        value={selectedCategory}
                        onChange={(e) => setSelectedCategory(e.target.value)}
                        className="w-full bg-slate-50 hover:bg-slate-100/80 border border-slate-200 text-slate-800 text-xs sm:text-sm font-bold rounded-2xl pl-3 pr-8 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer shadow-xs appearance-none transition-all"
                      >
                        {dynamicCategories.map((cat) => {
                          const icon = CATEGORY_ICONS[cat] || "📚";
                          // Ưu tiên hiển thị số lượng sách thực tế từ MongoDB API
                          const count =
                            categoryCounts[cat] !== undefined
                              ? categoryCounts[cat]
                              : cat === "Tất cả"
                              ? (totalStoreProducts || products.length)
                              : products.filter(
                                  (p) => p.category === cat || normalizeCategoryName(p.category) === cat
                                ).length;
                          return (
                            <option key={cat} value={cat}>
                              {icon} {cat} ({count} cuốn)
                            </option>
                          );
                        })}
                      </select>
                      {/* Đã chuẩn hóa mũi tên dropdown đơn bằng CSS SVG trong index.css */}
                    </div>
                  </div>

                  
                </div>

                {/* Search & Sort */}
                <div className="flex items-center space-x-2.5 w-full lg:w-auto justify-end flex-wrap sm:flex-nowrap">
                  <div className="relative w-full sm:w-56">
                    <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Tìm sách, tác giả, NXB..."
                      className="w-full pl-9 pr-3 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium"
                    />
                  </div>

                  <div className="flex items-center shrink-0">
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value)}
                      className="bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold rounded-xl px-2.5 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
                    >
                      <option value="default">Phổ biến</option>
                      <option value="price-asc">Giá: Thấp &rarr; Cao</option>
                      <option value="price-desc">Giá: Cao &rarr; Thấp</option>
                      <option value="rating">Đánh giá cao</option>
                    </select>
                  </div>

                  {/* Nút bấm mở/đóng Bộ lọc sách nâng cao */}
                  <button
                    type="button"
                    onClick={() => setIsAdvancedFilterOpen(!isAdvancedFilterOpen)}
                    className={`px-3 py-2 text-xs font-bold rounded-xl border transition-all flex items-center space-x-1.5 shrink-0 ${
                      isAdvancedFilterOpen || activeFiltersCount > 0
                        ? "bg-blue-50 border-blue-300 text-blue-700 shadow-sm"
                        : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <Filter className="w-3.5 h-3.5 text-blue-600" />
                    <span className="hidden sm:inline">Bộ Lọc Nâng Cao</span>
                    {activeFiltersCount > 0 && (
                      <span className="w-4 h-4 rounded-full bg-blue-600 text-white text-xs flex items-center justify-center font-bold">
                        {activeFiltersCount}
                      </span>
                    )}
                  </button>
                </div>
              </div>

              {/* BẢNG BỘ LỌC ĐA TIÊU CHÍ NÂNG CAO (COLLAPSIBLE ADVANCED FILTER PANEL) */}
              {(isAdvancedFilterOpen || activeFiltersCount > 0) && (
                <div className="bg-white p-5 rounded-3xl border border-blue-100 shadow-sm space-y-4 animate-in fade-in zoom-in-98 duration-200">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div className="flex items-center space-x-2">
                      <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center">
                        <Filter className="w-4 h-4" />
                      </div>
                      <h3 className="font-extrabold text-sm text-slate-900">
                        Bộ Lọc Đa Tiêu Chí Nhà Sách
                      </h3>
                      {activeFiltersCount > 0 && (
                        <span className="text-xs bg-blue-50 text-blue-700 px-2.5 py-0.5 rounded-full font-bold border border-blue-200">
                          Đang lọc {activeFiltersCount} tiêu chí
                        </span>
                      )}
                    </div>
                    {activeFiltersCount > 0 && (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="text-xs text-red-600 hover:text-red-700 font-bold hover:underline flex items-center space-x-1"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Đặt lại tất cả</span>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">

                    {/* 1. Lọc theo Khoảng giá */}
                    <div className="space-y-1.5">
                      <label className="font-bold text-slate-700 block">
                        Khoảng giá (VNĐ):
                      </label>
                      <select
                        value={selectedPriceRange}
                        onChange={(e) => setSelectedPriceRange(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 text-slate-800 text-xs font-semibold rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="all">Tất cả mức giá</option>
                        <option value="under-100k">Dưới 100.000 đ</option>
                        <option value="100k-250k">100.000 đ - 250.000 đ</option>
                        <option value="250k-500k">250.000 đ - 500.000 đ</option>
                        <option value="over-500k">Trên 500.000 đ</option>
                      </select>
                    </div>

                    {/* 2. Lọc theo Tác giả (Searchable Dropdown) */}
                    <div className="space-y-1.5">
                      <label className="font-bold text-slate-700 block">
                        Tác giả tác phẩm:
                      </label>
                      <SearchableSelect
                        value={selectedAuthor}
                        onChange={(val) => setSelectedAuthor(val)}
                        options={authorsList}
                        allLabel="Tất cả tác giả"
                        placeholder="Chọn tác giả..."
                        searchPlaceholder="🔍 Tìm theo tên tác giả..."
                      />
                    </div>

                    {/* 3. Lọc theo Nhà xuất bản (Searchable Dropdown - Tìm kiếm theo tên siêu tốc) */}
                    <div className="space-y-1.5">
                      <label className="font-bold text-slate-700 block">
                        Nhà xuất bản (NXB):
                      </label>
                      <SearchableSelect
                        value={selectedPublisher}
                        onChange={(val) => setSelectedPublisher(val)}
                        options={publishersList}
                        allLabel="Tất cả NXB"
                        placeholder="Chọn nhà xuất bản..."
                        searchPlaceholder="🔍 Tìm theo tên NXB..."
                      />
                    </div>

                    {/* 5. Lọc theo Đánh giá sao */}
                    <div className="space-y-1.5">
                      <label className="font-bold text-slate-700 block">
                        Đánh giá độc giả:
                      </label>
                      <select
                        value={selectedMinRating}
                        onChange={(e) => setSelectedMinRating(Number(e.target.value))}
                        className="w-full bg-slate-50 border border-slate-200 text-slate-800 text-xs font-semibold rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value={0}>Tất cả điểm đánh giá</option>
                        <option value={1}>⭐ Từ 1.0 sao trở lên</option>
                        <option value={2}>⭐ Từ 2.0 sao trở lên</option>
                        <option value={3}>⭐ Từ 3.0 sao trở lên</option>
                        <option value={4}>⭐ Từ 4.0 sao trở lên</option>
                        <option value={4.5}>⭐ Từ 4.5 sao trở lên</option>
                        <option value={4.8}>⭐ Bestseller từ 4.8 sao</option>
                      </select>
                    </div>
                  </div>

                  {/* Tùy chọn Tình trạng hàng */}
                  <div className="flex items-center space-x-3 pt-1 text-xs">
                    <label className="inline-flex items-center space-x-2 cursor-pointer font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200 transition-colors">
                      <input
                        type="checkbox"
                        checked={onlyInStock}
                        onChange={(e) => setOnlyInStock(e.target.checked)}
                        className="rounded text-blue-600 focus:ring-blue-500 w-4 h-4"
                      />
                      <span>Chỉ hiển thị sách còn hàng trong kho</span>
                    </label>
                  </div>
                </div>
              )}

              {/* Product Grid with Skeleton Loader */}
              {isLoadingStoreProducts && displayStoreProducts.length === 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                  {Array.from({ length: itemsPerPage }, (_, i) => (
                    <div key={`skel-${i}`} className="bg-white rounded-3xl border border-slate-200/80 p-3.5 shadow-sm space-y-3 animate-pulse">
                      <div className="aspect-[3/4] bg-slate-200 rounded-2xl w-full" />
                      <div className="h-4 bg-slate-200 rounded-md w-3/4" />
                      <div className="h-3 bg-slate-200 rounded-md w-1/2" />
                      <div className="h-6 bg-slate-200 rounded-xl w-2/3" />
                    </div>
                  ))}
                </div>
              ) : displayStoreProducts.length === 0 ? (
                <div className="space-y-8">
                  <div className="bg-white rounded-3xl p-8 sm:p-12 text-center border border-dashed border-slate-300 shadow-xs">
                    <ShoppingBag className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                    <h3 className="text-lg font-bold text-slate-700">Không tìm thấy sản phẩm chính xác</h3>
                    <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                      Không có sản phẩm nào khớp hoàn toàn với các tiêu chí bộ lọc đang chọn. Bạn có thể xóa bộ lọc hoặc khám phá ngay các tựa sách gợi ý nổi bật bên dưới:
                    </p>
                    <div className="mt-4 flex items-center justify-center space-x-3">
                      <button
                        onClick={() => {
                          setSearchQuery("");
                          setSelectedCategory("Tất cả");
                          setSortBy("default");
                          handleResetFilters();
                        }}
                        className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-all shadow-sm cursor-pointer flex items-center space-x-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Xóa tất cả bộ lọc</span>
                      </button>
                    </div>
                  </div>

                  {/* Phần Gợi ý sách phổ biến để không bao giờ để trang bị trống trơn */}
                  <div className="space-y-4 pt-2">
                    <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
                      <div className="flex items-center space-x-2">
                        <Sparkles className="w-5 h-5 text-amber-500" />
                        <h4 className="text-base font-extrabold text-slate-900">
                          Gợi Ý Các Tựa Sách Nổi Bật Dành Cho Bạn
                        </h4>
                      </div>
                      <span className="text-xs text-slate-500 font-medium hidden sm:inline">Tuyển chọn sách đọc nhiều nhất</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                      {(products.length > 0 ? products.slice(0, 8) : INITIAL_BOOKS.slice(0, 8)).map((prod) => (
                        <div
                          key={`rec-${prod.id}`}
                          className="bg-white rounded-3xl border border-slate-200/80 p-3.5 shadow-sm hover:shadow-md hover:border-blue-300 hover:-translate-y-1.5 transition-all duration-300 flex flex-col justify-between group"
                        >
                          <div
                            className="relative aspect-[3/4] rounded-2xl overflow-hidden bg-slate-100 cursor-pointer shadow-inner"
                            onClick={() => handleSelectProduct(prod)}
                          >
                            <img
                              src={prod.imageUrl}
                              alt={prod.name}
                              className="w-full h-full object-cover  transition-transform duration-500"
                              loading="lazy"
                            />
                            <div className="absolute inset-y-0 left-0 w-3.5 bg-gradient-to-r from-black/30 via-black/10 to-transparent pointer-events-none z-10" />
                            {prod.discountPercent > 0 && (
                              <div className="absolute top-2.5 left-2.5 bg-gradient-to-r from-red-600 to-rose-600 text-white text-xs font-black px-2 py-0.5 rounded-lg shadow-sm">
                                -{prod.discountPercent}%
                              </div>
                            )}
                          </div>

                          <div className="pt-3.5 flex-1 flex flex-col justify-between space-y-3">
                            <div>
                              <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5 flex-wrap gap-1">
                                <span className="font-bold text-xs text-blue-600 bg-blue-50 px-2 py-0.5 rounded-lg border border-blue-100">
                                  {prod.category}
                                </span>
                                {Boolean(prod.rating && prod.rating > 0) && (
                                  <div className="flex items-center text-amber-500 font-bold text-xs">
                                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400 mr-1" />
                                    <span>{typeof prod.rating === "number" ? prod.rating.toFixed(1) : "5.0"}</span>
                                  </div>
                                )}
                              </div>
                              <h3
                                onClick={() => handleSelectProduct(prod)}
                                className="font-bold text-sm text-slate-900 line-clamp-2 hover:text-blue-600 cursor-pointer transition-colors leading-snug h-10 flex items-start"
                                title={prod.name}
                              >
                                {prod.name}
                              </h3>
                              <p className="text-xs text-slate-500 font-medium truncate mt-1">
                                Tác giả: <span className="text-slate-700 font-semibold">{prod.author || "Nhiều tác giả"}</span>
                              </p>
                            </div>

                            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                              <div>
                                <span className="font-extrabold text-blue-600 text-base">
                                  {prod.price.toLocaleString("vi-VN")} đ
                                </span>
                                {prod.originalPrice > prod.price && (
                                  <span className="text-xs text-slate-500 line-through block">
                                    {prod.originalPrice.toLocaleString("vi-VN")} đ
                                  </span>
                                )}
                              </div>
                              <button
                                onClick={() => addToCart(prod)}
                                className="p-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-colors shadow-sm cursor-pointer"
                                title="Thêm vào giỏ hàng"
                              >
                                <ShoppingCart className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="relative">
                  {/* Thanh chỉ báo tải trang siêu tốc (Top Progress Bar) */}
                  {isLoadingStoreProducts && (
                    <div className="absolute -top-3.5 left-0 right-0 h-1 bg-blue-100 overflow-hidden rounded-full z-10 shadow-xs">
                      <div className="h-full bg-gradient-to-r from-blue-500 via-indigo-500 to-blue-600 animate-pulse w-full"></div>
                    </div>
                  )}
                  <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 transition-all duration-200 ${isLoadingStoreProducts && hasFetchedStoreProducts ? 'opacity-40 pointer-events-none' : 'opacity-100'}`}>
                    {!hasFetchedStoreProducts && isLoadingStoreProducts ? (
                      Array.from({ length: 12 }).map((_, idx) => (
                        <div
                          key={`store-skeleton-${idx}`}
                          className="bg-white rounded-3xl border border-slate-200/80 p-3.5 shadow-sm animate-pulse flex flex-col justify-between"
                        >
                          <div className="aspect-[3/4] rounded-2xl bg-slate-200" />
                          <div className="pt-3.5 space-y-3">
                            <div className="h-4 bg-slate-200 rounded w-1/3" />
                            <div className="h-5 bg-slate-200 rounded w-3/4" />
                            <div className="h-4 bg-slate-200 rounded w-1/2" />
                            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                              <div className="h-5 bg-slate-200 rounded w-20" />
                              <div className="h-9 w-9 bg-slate-200 rounded-xl" />
                            </div>
                          </div>
                        </div>
                      ))
                    ) : (
                      displayStoreProducts.map((prod) => (
                      <div
                        key={prod.id}
                        className="bg-white rounded-3xl border border-slate-200/80 p-3.5 shadow-sm hover:shadow-md hover:border-blue-300 hover:-translate-y-1.5 transition-all duration-300 flex flex-col justify-between group"
                      >
                        {/* Khung Bìa Sách 3D Tỷ Lệ 3:4 Chuẩn NXB */}
                        <div
                          className="relative aspect-[3/4] rounded-2xl overflow-hidden bg-slate-100 cursor-pointer shadow-inner"
                          onClick={() => handleSelectProduct(prod)}
                        >
                          <img
                            src={prod.imageUrl}
                            alt={prod.name}
                            onError={(e) => {
                              (e.target as HTMLImageElement).src = "https://images.unsplash.com/photo-1544947950-fa07a98d237f?auto=format&fit=crop&w=600&q=80";
                            }}
                            className="w-full h-full object-cover transition-transform duration-500"
                            loading="lazy"
                          />

                        {/* Hiệu ứng gáy sách chiều sâu 3D */}
                        <div className="absolute inset-y-0 left-0 w-3.5 bg-gradient-to-r from-black/30 via-black/10 to-transparent pointer-events-none z-10" />

                        {/* Giảm giá badge */}
                        {prod.discountPercent > 0 && (
                          <div className="absolute top-3 left-3 z-20 bg-gradient-to-r from-red-600 to-rose-600 text-white text-xs font-black px-2.5 py-1 rounded-xl shadow-md">
                            -{prod.discountPercent}%
                          </div>
                        )}

                        {/* Chỉ gắn huy hiệu Bestseller cho sách có đánh giá xuất sắc (tối thiểu 3 lượt đánh giá và rating >= 4.8) */}
                        {Boolean(
                          prod.rating &&
                          prod.rating >= 4.8 &&
                          (prod.reviewsCount !== undefined ? prod.reviewsCount >= 3 : true)
                        ) && (
                          <div className="absolute bottom-3 left-3 z-20 bg-gradient-to-r from-amber-400 to-yellow-400 text-slate-900 text-xs font-black px-2 py-0.5 rounded-lg shadow-md flex items-center space-x-1 border border-amber-300/60 backdrop-blur-xs">
                            <span>⭐ Bestseller</span>
                          </div>
                        )}

                        {/* Tạm hết hàng overlay */}
                        {!prod.inStock && (
                          <div className="absolute inset-0 z-30 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center text-white text-xs font-bold">
                            Tạm Hết Hàng
                          </div>
                        )}
                      </div>

                      {/* Thông tin chi tiết sách */}
                      <div className="pt-3.5 flex-1 flex flex-col justify-between space-y-3">
                        <div>
                          {/* Thể loại & Loại quyển sách & Tồn kho & Đánh giá */}
                          <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5 flex-wrap gap-1">
                            <div className="flex items-center space-x-1">
                              <span className="font-bold text-xs text-blue-600 bg-blue-50 px-2 py-0.5 rounded-lg border border-blue-100">
                                {prod.category}
                              </span>
                            </div>
                            {prod.inStock && prod.stockQuantity !== undefined && prod.stockQuantity <= 5 && (
                              <span className="text-xs text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md font-black">
                                ⚡ Còn {prod.stockQuantity}
                              </span>
                            )}
                            {Boolean(
                              prod.reviewsCount &&
                              prod.reviewsCount > 0 &&
                              prod.rating &&
                              prod.rating > 0
                            ) ? (
                              <div className="flex items-center text-amber-500 font-bold text-xs">
                                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400 mr-1" />
                                <span>{typeof prod.rating === "number" ? prod.rating.toFixed(1) : "5.0"}</span>
                                <span className="text-slate-500 text-xs ml-1 font-normal">
                                  ({prod.reviewsCount})
                                </span>
                              </div>
                            ) : (
                              <div className="flex items-center text-slate-500 text-xs font-medium">
                                <span className="bg-slate-100 text-slate-500 px-2 py-0.5 rounded-md text-xs">
                                  Chưa có đánh giá
                                </span>
                              </div>
                            )}
                          </div>

                          {/* Tên Sách - Cố định chiều cao 2 dòng để căn đều thẻ */}
                          <h3
                            onClick={() => handleSelectProduct(prod)}
                            className="font-bold text-sm text-slate-900 line-clamp-2 hover:text-blue-600 cursor-pointer transition-colors leading-snug h-10 flex items-start"
                            title={prod.name}
                          >
                            {prod.name}
                          </h3>

                          {/* Tên Tác Giả */}
                          <p className="text-xs text-slate-500 font-medium truncate mt-1">
                            Tác giả: <span className="text-slate-700 font-semibold">{prod.author || "Nhiều tác giả"}</span>
                          </p>
                        </div>

                        {/* Giá & Nút hành động */}
                        <div>
                          <div className="flex items-baseline space-x-2">
                            <span className="text-base font-black text-red-600">
                              {formatVND(prod.price)}
                            </span>
                            {prod.originalPrice > prod.price && (
                              <span className="text-xs text-slate-500 line-through">
                                {formatVND(prod.originalPrice)}
                              </span>
                            )}
                          </div>

                          {/* Action buttons */}
                          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center space-x-2">
                            <button
                              onClick={() => handleSelectProduct(prod)}
                              className="flex-1 py-2.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 hover:text-blue-600 rounded-xl transition-all text-center flex items-center justify-center space-x-1"
                            >
                              <BookOpen className="w-3.5 h-3.5 opacity-70" />
                              <span>Chi tiết</span>
                            </button>
                            <button
                              onClick={() => addToCart(prod)}
                              disabled={!prod.inStock}
                              className={`flex-1 py-2.5 text-xs font-bold rounded-xl transition-all flex items-center justify-center space-x-1.5 active:scale-95 ${
                                prod.inStock
                                  ? "bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-md hover:shadow-lg hover:shadow-blue-500/30"
                                  : "bg-slate-200 text-slate-500 cursor-not-allowed"
                              }`}
                            >
                              <ShoppingCart className="w-3.5 h-3.5" />
                              <span>{prod.inStock ? "Thêm vào giỏ" : "Hết hàng"}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))
                )}
                  </div>
                </div>
              )}

              {/* THANH ĐIỀU HƯỚNG PHÂN TRANG (PAGINATION CONTROLS) */}
              {displayStoreProducts.length > 0 && (
                <div className="mt-10 pt-6 border-t border-slate-200/80 flex flex-col sm:flex-row items-center justify-between gap-4">
                  {/* Thông tin số lượng hiển thị */}
                  <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs text-slate-500">
                    <span>
                      Hiển thị{" "}
                      <strong className="text-slate-800 font-bold">
                        {(currentPage - 1) * itemsPerPage + 1} -{" "}
                        {Math.min(currentPage * itemsPerPage, displayTotalStoreProducts)}
                      </strong>{" "}
                      trên tổng số{" "}
                      <strong className="text-slate-800 font-bold">
                        {displayTotalStoreProducts.toLocaleString("vi-VN")}
                      </strong>{" "}
                      cuốn sách
                    </span>
                    <span className="text-slate-300 hidden sm:inline">&bull;</span>
                    {/* Bộ chọn số lượng hiển thị trên 1 trang */}
                    <div className="flex items-center space-x-1.5">
                      <span className="text-slate-500">Xem mỗi trang:</span>
                      <select
                        value={itemsPerPage}
                        onChange={(e) => {
                          setItemsPerPage(Number(e.target.value));
                          setCurrentPage(1);
                        }}
                        className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer shadow-xs"
                      >
                        <option value={8}>8 cuốn (2 hàng)</option>
                        <option value={12}>12 cuốn (3 hàng)</option>
                        <option value={16}>16 cuốn (4 hàng)</option>
                      </select>
                    </div>
                  </div>

                  {/* Nút điều hướng các trang */}
                  {displayTotalStorePages > 1 && (
                    <div className="flex items-center space-x-1.5">
                      {/* Nút Trang trước */}
                      <button
                        onClick={() => {
                          const newPage = Math.max(1, currentPage - 1);
                          setCurrentPage(newPage);
                          document.getElementById("product-grid")?.scrollIntoView({ behavior: "smooth" });
                        }}
                        onMouseEnter={() => prefetchStorePage(Math.max(1, currentPage - 1))}
                        disabled={currentPage === 1}
                        className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center space-x-1 border transition-all ${
                          currentPage === 1
                            ? "bg-slate-50 text-slate-300 border-slate-200 cursor-not-allowed"
                            : "bg-white hover:bg-slate-50 text-slate-700 border-slate-200 hover:border-blue-300 shadow-xs cursor-pointer"
                        }`}
                        title="Trang trước"
                      >
                        <ChevronLeft className="w-4 h-4" />
                        <span className="hidden sm:inline">Trước</span>
                      </button>

                      {/* Các nút số trang tối ưu O(1) hiển thị 5-7 nút, không tạo mảng 1.000 phần tử */}
                      {(() => {
                        const items: (number | string)[] = [];
                        if (displayTotalStorePages <= 7) {
                          for (let i = 1; i <= displayTotalStorePages; i++) items.push(i);
                        } else {
                          items.push(1);
                          if (currentPage > 3) items.push("dots-prev");
                          const start = Math.max(2, currentPage - 1);
                          const end = Math.min(displayTotalStorePages - 1, currentPage + 1);
                          for (let i = start; i <= end; i++) items.push(i);
                          if (currentPage < displayTotalStorePages - 2) items.push("dots-next");
                          items.push(displayTotalStorePages);
                        }
                        return items.map((item, idx) => {
                          if (item === "dots-prev" || item === "dots-next") {
                            return (
                              <span key={`dots-${idx}`} className="px-1 text-slate-500 select-none">
                                &hellip;
                              </span>
                            );
                          }
                          const pageNum = Number(item);
                          return (
                            <button
                              key={pageNum}
                              onClick={() => {
                                setCurrentPage(pageNum);
                                document.getElementById("product-grid")?.scrollIntoView({ behavior: "smooth" });
                              }}
                              onMouseEnter={() => prefetchStorePage(pageNum)}
                              className={`w-9 h-9 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                                currentPage === pageNum
                                  ? "bg-gradient-to-tr from-blue-600 to-indigo-600 text-white shadow-md scale-105"
                                  : "bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 hover:border-slate-300 shadow-xs"
                              }`}
                            >
                              {pageNum}
                            </button>
                          );
                        });
                      })()}

                      {/* Nút Trang sau */}
                      <button
                        onClick={() => {
                          const newPage = Math.min(displayTotalStorePages, currentPage + 1);
                          setCurrentPage(newPage);
                          document.getElementById("product-grid")?.scrollIntoView({ behavior: "smooth" });
                        }}
                        onMouseEnter={() => prefetchStorePage(Math.min(displayTotalStorePages, currentPage + 1))}
                        disabled={currentPage === displayTotalStorePages}
                        className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center space-x-1 border transition-all ${
                          currentPage === displayTotalStorePages
                            ? "bg-slate-50 text-slate-300 border-slate-200 cursor-not-allowed"
                            : "bg-white hover:bg-slate-50 text-slate-700 border-slate-200 hover:border-blue-300 shadow-xs cursor-pointer"
                        }`}
                        title="Trang tiếp theo"
                      >
                        <span className="hidden sm:inline">Sau</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
          )
        )}

        {/* TAB 2: GIỚI THIỆU SHOP (ABOUT US) */}
        {activeTab === "about" && (
          <div className="space-y-8 animate-in fade-in duration-200">
            {/* About Hero */}
            <section className="bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white rounded-3xl p-8 sm:p-12 relative overflow-hidden shadow-md">
              <div className="relative z-10 max-w-3xl space-y-4">
                
                <h2 className="text-3xl sm:text-4xl font-black tracking-tight leading-tight">
                  Chào mừng bạn đến với BookStore
                </h2>
                <p className="text-slate-300 text-sm sm:text-base leading-relaxed max-w-prose">
                  <strong>BookStore</strong> được thành lập với sứ mệnh lan tỏa văn hóa đọc, mang đến cho độc giả, học sinh, sinh viên và cộng đồng yêu tri thức những tựa sách văn học, kinh tế, công nghệ lập trình và phát triển bản thân xuất sắc nhất từ các Nhà xuất bản uy tín hàng đầu.
                </p>
              </div>
            </section>

            {/* Core Values - Bố cục ngang chuẩn loại bỏ lỗi ICON TILE STACKED ABOVE HEADING */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-3">
                <div className="flex items-center space-x-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                    <Award className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-bold text-slate-900">100% Sách Thật Chuẩn NXB</h3>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed max-w-prose">
                  Tất cả tác phẩm tại BookStore đều có bản quyền chính thức từ NXB Trẻ, Kim Đồng, Hội Nhà Văn, Thông Tin Truyền Thông... nói không với sách in lậu.
                </p>
              </div>

              <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-3">
                <div className="flex items-center space-x-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                    <RotateCcw className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-bold text-slate-900">Đổi Trả Sách 7 Ngày</h3>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed max-w-prose">
                  Hỗ trợ đổi mới cuốn sách miễn phí trong 7 ngày nếu phát sinh lỗi in ấn, nhầm trang hoặc hư hỏng trong quá trình vận chuyển.
                </p>
              </div>

              <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-3">
                <div className="flex items-center space-x-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                    <Headphones className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-bold text-slate-900">Tư Vấn Văn Hóa Đọc</h3>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed max-w-prose">
                  Đội ngũ thủ thư am hiểu sâu sắc về các dòng sách, luôn sẵn sàng lắng nghe và gợi ý tác phẩm phù hợp nhất với mục tiêu học tập và thư giãn của bạn.
                </p>
              </div>
            </div>

            {/* Store Stats */}
            <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
                <div>
                  <div className="text-3xl sm:text-4xl font-black text-blue-600">10,000+</div>
                  <div className="text-xs text-slate-700 font-bold mt-1">Độc Giả Thân Thiết</div>
                </div>
                <div>
                  <div className="text-3xl sm:text-4xl font-black text-blue-600">100%</div>
                  <div className="text-xs text-slate-700 font-bold mt-1">Sách Thật Chuẩn NXB</div>
                </div>
                <div>
                  <div className="text-3xl sm:text-4xl font-black text-blue-600">7 Ngày</div>
                  <div className="text-xs text-slate-700 font-bold mt-1">Đổi Trả Miễn Phí</div>
                </div>
                <div>
                  <div className="text-3xl sm:text-4xl font-black text-blue-600">24/7</div>
                  <div className="text-xs text-slate-700 font-bold mt-1">Tư Vấn Đọc Sách</div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: LIÊN HỆ (CONTACT US) */}
        {activeTab === "contact" && (
          <div className="space-y-8 animate-in fade-in duration-200">
            <div className="text-center max-w-2xl mx-auto space-y-2">
              <h2 className="text-3xl font-black text-slate-900">Liên Hệ Với BookStore</h2>
              <p className="text-xs sm:text-sm text-slate-600">
                Chúng tôi luôn lắng nghe và sẵn sàng hỗ trợ bạn bất cứ lúc nào.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              {/* Contact Information */}
              <div className="space-y-4">
                <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-4">
                  <h3 className="font-bold text-slate-900 text-base border-b border-slate-100 pb-3">
                    Thông Tin Liên Hệ
                  </h3>

                  <div className="space-y-4 text-xs">
                    <div className="flex items-start space-x-3">
                      <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0 mt-0.5">
                        <MapPin className="w-4 h-4" />
                      </div>
                      <div>
                        <strong className="block text-slate-800 font-bold">Địa chỉ cửa hàng:</strong>
                        <span className="text-slate-600">33 Xô Viết Nghệ Tĩnh, Quận Cẩm Lệ, TP. Đà Nẵng</span>
                      </div>
                    </div>

                    <div className="flex items-start space-x-3">
                      <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 mt-0.5">
                        <Phone className="w-4 h-4" />
                      </div>
                      <div>
                        <strong className="block text-slate-800 font-bold">Hotline tư vấn &amp; đặt hàng:</strong>
                        <span className="text-slate-600 font-semibold">1900 8888 &middot; 0905 123 456</span>
                      </div>
                    </div>

                    <div className="flex items-start space-x-3">
                      <div className="w-8 h-8 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center shrink-0 mt-0.5">
                        <Mail className="w-4 h-4" />
                      </div>
                      <div>
                        <strong className="block text-slate-800 font-bold">Email hỗ trợ:</strong>
                        <span className="text-slate-600">contact@bookstore.vn &middot; support@bookstore.vn</span>
                      </div>
                    </div>

                    <div className="flex items-start space-x-3">
                      <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0 mt-0.5">
                        <Clock className="w-4 h-4" />
                      </div>
                      <div>
                        <strong className="block text-slate-800 font-bold">Giờ làm việc:</strong>
                        <span className="text-slate-600">8:00 - 21:30 (Thứ 2 - Chủ Nhật)</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Bản Đồ Chỉ Đường Trực Tiếp (Interactive Google Map Embed) */}
                <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
                  <div className="p-3.5 sm:p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                    <div className="flex items-center space-x-2.5">
                      <div className="w-8 h-8 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                        <MapPin className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="font-bold text-xs sm:text-sm text-slate-900">Bản Đồ Chỉ Đường</h4>
                        <p className="text-xs text-slate-500 font-medium">Đại học Đông Á &bull; 33 Xô Viết Nghệ Tĩnh, Đà Nẵng</p>
                      </div>
                    </div>
                    <a
                      href="https://maps.google.com/?q=Đại+học+Đông+Á+33+Xô+Viết+Nghệ+Tĩnh+Đà+Nẵng"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-bold text-blue-600 hover:text-blue-700 hover:underline flex items-center space-x-1 shrink-0"
                      title="Mở chỉ đường trên ứng dụng Google Maps"
                    >
                      <span>Mở Map</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                  <div className="relative w-full h-64 sm:h-72 bg-slate-100 overflow-hidden">
                    <iframe
                      title="Bản đồ chỉ đường BookStore - Đại học Đông Á"
                      src="https://maps.google.com/maps?q=33+X%C3%B4+Vi%E1%BA%BFt+Ngh%E1%BB%87+T%C4%A9nh,+H%C3%B2a+C%C6%B0%E1%BB%9Dng+Nam,+H%E1%BA%A3i+Ch%C3%A2u,+%C4%90%C3%A0+N%E1%BA%B5ng&t=&z=16&ie=UTF8&iwloc=&output=embed"
                      width="100%"
                      height="100%"
                      style={{ border: 0 }}
                      allowFullScreen={false}
                      loading="lazy"
                      referrerPolicy="no-referrer-when-downgrade"
                      className="w-full h-full"
                    />

                    {/* Mũi tên đỏ và ghim định vị nổi bật chỉ thẳng vào vị trí địa chỉ */}
                    <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-full pointer-events-none z-10 flex flex-col items-center">
                      <div className="bg-red-600 text-white text-[11px] font-bold px-3 py-1 rounded-full shadow-xl flex items-center space-x-1 whitespace-nowrap animate-bounce border-2 border-white">
                        <MapPin className="w-3.5 h-3.5 fill-white text-red-600" />
                        <span>BookStore Tại Đây</span>
                      </div>
                      <div className="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[8px] border-t-red-600 -mt-0.5 shadow-sm"></div>
                    </div>

                    {/* Thẻ chú thích địa chỉ cửa hàng góc bản đồ */}
                    <div className="absolute bottom-3 left-3 right-3 sm:right-auto bg-white/95 backdrop-blur-xs px-3.5 py-2 rounded-2xl shadow-lg border border-red-200/90 flex items-center space-x-2.5 pointer-events-none z-10">
                      <div className="relative flex items-center justify-center shrink-0">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                        <MapPin className="w-4 h-4 text-red-600 fill-red-500 relative z-10" />
                      </div>
                      <div className="leading-tight">
                        <div className="text-xs font-bold text-slate-900 flex items-center space-x-1.5">
                          <span>33 Xô Viết Nghệ Tĩnh</span>
                          <span className="text-[10px] text-red-600 bg-red-50 font-bold px-1.5 py-0.5 rounded-md border border-red-100">Điểm Đến</span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-medium">Đại học Đông Á, Q. Hải Châu, Đà Nẵng</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Contact Message Form */}
              <div className="lg:col-span-2">
                <div className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200 shadow-sm">
                  <h3 className="font-bold text-slate-900 text-lg mb-1">Gửi Lời Nhắn Trực Tuyến</h3>
                  <p className="text-xs text-slate-600 mb-6 max-w-prose">
                    Điền thông tin bên dưới, nhân viên hỗ trợ của BookStore sẽ phản hồi bạn trong vòng 15 phút.
                  </p>

                  <form onSubmit={handleContactSubmit} className="space-y-4 text-xs">
                    {/* Nếu đã đăng nhập: Tự động dùng thông tin tài khoản, dạng phẳng không lồng thẻ (NESTED CARDS) */}
                    {currentUser ? (
                      <div className="border-b border-slate-100 pb-4 mb-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center space-x-3.5">
                            <img
                              src={currentUser.avatarUrl || DEFAULT_AVATAR}
                              alt={currentUser.name}
                              className="w-11 h-11 rounded-full object-cover shrink-0"
                            />
                            <div>
                              <div className="flex items-center space-x-2">
                                <span className="font-bold text-slate-900 text-sm">{currentUser.name}</span>
                                <span className="text-xs text-blue-700 font-bold flex items-center">
                                  <CheckCircle2 className="w-3.5 h-3.5 inline mr-1 text-blue-600" />
                                  <span>ĐÃ ĐĂNG NHẬP</span>
                                </span>
                              </div>
                              <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span className="flex items-center">
                                  <Mail className="w-3.5 h-3.5 text-slate-500 inline mr-1" />
                                  {currentUser.email}
                                </span>
                                {currentUser.phone && (
                                  <span className="flex items-center">
                                    <Phone className="w-3.5 h-3.5 text-slate-500 inline mr-1" />
                                    {currentUser.phone}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                          <span className="text-xs text-blue-700 font-semibold self-start sm:self-auto">
                            ✓ Tự động gửi kèm thông tin tài khoản
                          </span>
                        </div>
                      </div>
                    ) : (
                      /* Nếu chưa đăng nhập: Hiển thị các ô nhập Họ tên, SĐT, Email */
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              Họ và tên của bạn *
                            </label>
                            <input
                              type="text"
                              required
                              placeholder="Nguyễn Văn A"
                              value={contactForm.name}
                              onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })}
                              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                          </div>

                          <div>
                            <label className="block font-semibold text-slate-700 mb-1">
                              Số điện thoại *
                            </label>
                            <input
                              type="tel"
                              required
                              placeholder="0905 123 456"
                              value={contactForm.phone}
                              onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })}
                              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            Địa chỉ Email
                          </label>
                          <input
                            type="email"
                            placeholder="you@example.com"
                            value={contactForm.email}
                            onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })}
                            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </div>
                      </>
                    )}

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Nội dung lời nhắn hoặc yêu cầu hỗ trợ *
                      </label>
                      <textarea
                        rows={4}
                        required
                        placeholder="Tôi muốn tư vấn về tựa sách Clean Code hoặc đặt sách số lượng lớn cho thư viện..."
                        value={contactForm.message}
                        onChange={(e) => setContactForm({ ...contactForm, message: e.target.value })}
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <button
                      type="submit"
                      className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs shadow-md transition-all flex items-center justify-center space-x-2"
                    >
                      <Send className="w-4 h-4" />
                      <span>Gửi Tin Nhắn Cho BookStore</span>
                    </button>
                  </form>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: GIỎ HÀNG TOÀN TRANG (FULL-PAGE CART) */}
        {activeTab === "cart" && (
          <React.Suspense fallback={<SuspenseFallback />}>
            <CartPage
              cart={cart}
              selectedProductIds={selectedCartIds}
              onToggleSelectProduct={handleToggleCartSelect}
              onToggleSelectAll={handleToggleSelectAll}
              onUpdateQuantity={updateQuantity}
              onRemoveFromCart={removeFromCart}
              onClearCart={handleClearCart}
              onContinueShopping={() => switchTab("products")}
              onProceedToCheckout={handleOpenCheckout}
              onSelectProduct={handleSelectProduct}
              suggestedProducts={products}
              promoCode={promoCode}
              setPromoCode={setPromoCode}
              appliedDiscount={appliedDiscount}
              onApplyCoupon={handleApplyCoupon}
              subtotal={subtotal}
              discountAmount={discountAmount}
              shippingFee={shippingFee}
              totalAmount={finalTotal}
            />
          </React.Suspense>
        )}

        {/* TAB 5: ĐƠN HÀNG CỦA TÔI (MY ORDERS TRANG RIÊNG BIỆT - 4 Ô GỘP SHOPEE) */}
        {activeTab === "orders" && (
          <React.Suspense fallback={<SuspenseFallback />}>
            <MyOrdersPage
              orders={userScopedOrders}
              currentUser={currentUser}
              isLoading={isLoadingOrders}
              initialTab={ordersTabSelection}
              onContinueShopping={() => switchTab("products")}
              onReorder={handleReorder}
              onOpenAuth={() => {
                setAuthTab("login");
                setIsAuthModalOpen(true);
              }}
              onPrintInvoice={(ord) => setSelectedInvoiceOrder(ord)}
              onConfirmReceived={handleConfirmReceived}
              onReviewOrder={handleReviewOrder}
              onTriggerPickup={handleTriggerPickup}
              onCancelOrder={(orderId) => handleUpdateOrderStatus(orderId, "Đã hủy")}
              onPayOrder={(ord) => {
                setSwitchMethodOrder(ord);
              }}
            />
          </React.Suspense>
        )}

        {/* TAB 6: HỒ SƠ ĐỘC GIẢ (USER PROFILE TRANG RIÊNG BIỆT) */}
        {activeTab === "profile" && (
          <React.Suspense fallback={<SuspenseFallback />}>
            <ProfilePage
              currentUser={currentUser}
              onUpdateProfile={handleUpdateProfile}
              orders={userScopedOrders}
              ordersCount={userScopedOrders.length}
              wishlistCount={wishlist.length}
              onNavigateToOrders={handleNavigateToOrders}
              onNavigateToWishlist={() => setIsWishlistOpen(true)}
              onOpenAuth={() => {
                setAuthTab("login");
                setIsAuthModalOpen(true);
              }}
              onLogout={handleLogout}
              onContinueShopping={() => switchTab("products")}
            />
          </React.Suspense>
        )}

        {/* TAB 7: TRUNG TÂM THÔNG BÁO (NOTIFICATIONS PAGE RIÊNG BIỆT) */}
        {activeTab === "notifications" && (
          <React.Suspense fallback={<SuspenseFallback />}>
            <NotificationsPage
              notifications={notifications}
              unreadCount={unreadNotificationsCount}
              currentUser={currentUser}
              onOpenAuthModal={() => {
                setAuthError(null);
                setAuthTab("login");
                setIsAuthModalOpen(true);
              }}
              onMarkAsRead={handleMarkNotificationAsRead}
              onMarkAllAsRead={handleMarkAllNotificationsAsRead}
              onDeleteNotification={handleDeleteNotification}
              onDeleteAllNotifications={handleDeleteAllNotifications}
              onNavigateToOrders={() => switchTab("orders")}
              onNavigateToProducts={() => switchTab("products")}
              onRefresh={fetchNotifications}
            />
          </React.Suspense>
        )}

        {/* TAB 8: ĐIỀU KHOẢN DỊCH VỤ (/terms) */}
        {activeTab === "terms" && (
          <div className="space-y-6 max-w-4xl mx-auto bg-white p-6 sm:p-10 rounded-3xl border border-slate-200 shadow-sm animate-in fade-in">
            <div className="border-b border-slate-100 pb-4">
              <span className="text-xs font-bold text-blue-600 bg-blue-50 px-3 py-1 rounded-full uppercase tracking-wider">
                Quy Định &amp; Chính Sách
              </span>
              <h1 className="text-2xl sm:text-3xl font-black text-slate-900 mt-2">
                Điều Khoản Dịch Vụ Nhà Sách BookStore
              </h1>
              <p className="text-xs text-slate-500 mt-1">Cập nhật lần cuối: Tháng 11/2026</p>
            </div>

            <div className="space-y-5 text-xs sm:text-sm text-slate-700 leading-relaxed">
              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">1. Giới Thiệu &amp; Chấp Thuận Điều Khoản</h2>
                <p>
                  Chào mừng quý độc giả đến với BookStore - Nhà sách trực tuyến uy tín và chuẩn mực. Khi truy cập và mua hàng tại hệ thống của chúng tôi, quý khách đồng ý tuân thủ toàn bộ các điều khoản và quy định được nêu rõ tại đây.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">2. Chính Sách Đặt Hàng &amp; Voucher FREESHIP</h2>
                <p>
                  Mọi tài khoản và mọi đơn hàng mua sắm tại BookStore đều được hưởng quyền lợi áp dụng mã voucher <strong>FREESHIP</strong> miễn phí giao hàng toàn quốc. Nếu đơn hàng không nhập mã voucher, phí vận chuyển tiêu chuẩn 30.000₫ sẽ được áp dụng.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">3. Chính Sách Đánh Giá Sản Phẩm</h2>
                <p>
                  Để đảm bảo tính trung thực và khách quan tuyệt đối cho cộng đồng độc giả, chỉ những khách hàng đã thực tế mua sách và có đơn hàng giao thành công mới được quyền gửi bài đánh giá và nhận xét sản phẩm.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">4. Chính Sách Đổi Trả Sách Trong 7 Ngày</h2>
                <p>
                  BookStore cam kết 100% sách thật chuẩn bản quyền Nhà xuất bản. Quý khách được đổi trả sách hoàn toàn miễn phí trong vòng 7 ngày kể từ ngày nhận hàng nếu phát hiện lỗi in ấn, sách rách trang hoặc hư hỏng do vận chuyển.
                </p>
              </section>
            </div>

            <div className="pt-6 border-t border-slate-100 flex items-center justify-between">
              <button
                type="button"
                onClick={() => switchTab("products")}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center space-x-1.5"
              >
                <ArrowRight className="w-4 h-4 rotate-180" />
                <span>Quay Lại Tủ Sách</span>
              </button>
              <button
                type="button"
                onClick={() => switchTab("privacy")}
                className="text-xs font-bold text-blue-600 hover:underline"
              >
                Xem Chính Sách Bảo Mật →
              </button>
            </div>
          </div>
        )}

        {/* TAB 9: CHÍNH SÁCH BẢO MẬT (/privacy) */}
        {activeTab === "privacy" && (
          <div className="space-y-6 max-w-4xl mx-auto bg-white p-6 sm:p-10 rounded-3xl border border-slate-200 shadow-sm animate-in fade-in">
            <div className="border-b border-slate-100 pb-4">
              <span className="text-xs font-bold text-emerald-600 bg-emerald-50 px-3 py-1 rounded-full uppercase tracking-wider">
                Bảo Vệ Dữ Liệu
              </span>
              <h1 className="text-2xl sm:text-3xl font-black text-slate-900 mt-2">
                Chính Sách Bảo Mật Thông Tin Khách Hàng
              </h1>
              <p className="text-xs text-slate-500 mt-1">Cập nhật lần cuối: Tháng 11/2026</p>
            </div>

            <div className="space-y-5 text-xs sm:text-sm text-slate-700 leading-relaxed">
              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">1. Thu Thập Dữ Liệu Khách Hàng</h2>
                <p>
                  BookStore chỉ thu thập các thông tin tối thiểu cần thiết phục vụ xử lý giao hàng và chăm sóc khách hàng: Họ tên, số điện thoại, địa chỉ nhận hàng và địa chỉ email. Chúng tôi cam kết không chia sẻ dữ liệu với bên thứ ba vì bất kỳ mục đích thương mại nào.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">2. Bảo Mật Thanh Toán</h2>
                <p>
                  Mọi giao dịch qua VietQR, VNPAY, MoMo đều được xử lý qua cổng thanh toán bảo mật với cơ chế mã hóa đầu cuối. BookStore không lưu trữ mật khẩu thanh toán hay thông tin thẻ ngân hàng của quý khách.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-bold text-base text-slate-900">3. Quyền Của Chủ Thể Dữ Liệu</h2>
                <p>
                  Quý khách có toàn quyền xem, chỉnh sửa thông tin cá nhân trong mục Hồ Sơ hoặc yêu cầu đóng băng, xóa tài khoản vĩnh viễn khi không còn nhu cầu sử dụng.
                </p>
              </section>
            </div>

            <div className="pt-6 border-t border-slate-100 flex items-center justify-between">
              <button
                type="button"
                onClick={() => switchTab("products")}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center space-x-1.5"
              >
                <ArrowRight className="w-4 h-4 rotate-180" />
                <span>Quay Lại Tủ Sách</span>
              </button>
              <button
                type="button"
                onClick={() => switchTab("terms")}
                className="text-xs font-bold text-blue-600 hover:underline"
              >
                Xem Điều Khoản Dịch Vụ →
              </button>
            </div>
          </div>
        )}

        {/* TAB 10: TRANG 404 KHÔNG TÌM THẤY (/not_found) */}
        {activeTab === "not_found" && (
          <div className="max-w-md mx-auto text-center py-16 px-4 space-y-5 animate-in fade-in">
            <div className="w-24 h-24 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center mx-auto shadow-inner">
              <BookOpen className="w-12 h-12 stroke-[1.5]" />
            </div>
            <div className="space-y-2">
              <span className="text-4xl sm:text-5xl font-black text-slate-900 tracking-tight block">404</span>
              <h2 className="text-xl sm:text-2xl font-bold text-slate-800">
                Không Tìm Thấy Trang Yêu Cầu
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 max-w-sm mx-auto leading-relaxed">
                Đường dẫn bạn vừa truy cập không tồn tại hoặc đã được thay đổi. Vui lòng quay lại tủ sách để tiếp tục khám phá tri thức.
              </p>
            </div>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => switchTab("products")}
                className="inline-flex items-center space-x-2 bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-2xl text-xs sm:text-sm font-bold shadow-lg transition-all transform hover:-translate-y-0.5"
              >
                <ArrowRight className="w-4 h-4 rotate-180" />
                <span>Quay Lại Trang Chủ BookStore</span>
              </button>
            </div>
          </div>
        )}

        {/* AUTHENTICATION MODAL */}
        {isAuthModalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-md w-full shadow-lg border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-200">
              <div className="relative bg-slate-50 border-b border-slate-200 p-4 pb-0 flex items-center justify-between">
                <div className="flex space-x-2">
                  <button
                    onClick={() => {
                      setAuthError(null);
                      setAuthTab("login");
                    }}
                    className={`pb-3 px-4 text-xs font-bold transition-all border-b-2 ${
                      authTab === "login"
                        ? "border-blue-600 text-blue-600"
                        : "border-transparent text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    Đăng Nhập
                  </button>
                  <button
                    onClick={() => {
                      setAuthError(null);
                      setAuthTab("register");
                    }}
                    className={`pb-3 px-4 text-xs font-bold transition-all border-b-2 ${
                      authTab === "register"
                        ? "border-blue-600 text-blue-600"
                        : "border-transparent text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    Đăng Ký
                  </button>
                  {authTab === "forgot" && (
                    <button
                      className="pb-3 px-4 text-xs font-bold transition-all border-b-2 border-blue-600 text-blue-600"
                    >
                      Quên Mật Khẩu
                    </button>
                  )}
                </div>

                <button
                  onClick={() => {
                    setIsAuthModalOpen(false);
                    setAuthError(null);
                  }}
                  className="absolute top-4 right-4 text-slate-500 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-200 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6">
                {authTab === "login" ? (
                  <form onSubmit={handleLogin} className="space-y-4">
                    <div className="text-center mb-2">
                      <h3 className="text-lg font-bold text-slate-900">
                        Chào mừng đến với BookStore
                      </h3>
                      <p className="text-xs text-slate-500">
                        Đăng nhập để theo dõi đơn hàng và nhận ưu đãi
                      </p>
                    </div>

                    {authError && (
                      <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-600 flex items-start space-x-2.5 animate-in fade-in">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
                        <span className="font-semibold leading-relaxed">{authError}</span>
                      </div>
                    )}

                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Email hoặc Số điện thoại
                        </label>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            required
                            placeholder="admin@bookstore.vn hoặc số điện thoại của bạn"
                            value={loginEmail}
                            onChange={(e) => {
                              setLoginEmail(e.target.value);
                              if (authError) setAuthError(null);
                            }}
                            className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-semibold text-slate-700">
                            Mật khẩu
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setAuthError(null);
                              setForgotStep(1);
                              setForgotMessage(null);
                              setForgotEmailOrPhone(loginEmail);
                              setAuthTab("forgot");
                            }}
                            className="text-xs text-blue-600 font-semibold hover:underline"
                          >
                            Quên mật khẩu?
                          </button>
                        </div>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <input
                            type={showPassword ? "text" : "password"}
                            required
                            placeholder="••••••••"
                            value={loginPassword}
                            onChange={(e) => {
                              setLoginPassword(e.target.value);
                              if (authError) setAuthError(null);
                            }}
                            className="w-full pl-10 pr-10 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword(!showPassword)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-600"
                          >
                            {showPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-md transition-all flex items-center justify-center space-x-2"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>Đăng Nhập Ngay</span>
                    </button>

                    <div className="pt-3 border-t border-slate-100 text-center">
                      <p className="text-xs text-slate-500">
                        Chưa có tài khoản?{" "}
                        <button
                          type="button"
                          onClick={() => {
                            setAuthError(null);
                            setAuthTab("register");
                          }}
                          className="text-blue-600 font-bold hover:underline"
                        >
                          Đăng ký ngay
                        </button>
                      </p>
                    </div>
                  </form>
                ) : authTab === "register" ? (
                  <form onSubmit={handleRegister} className="space-y-3 text-xs">
                    <div className="text-center mb-2">
                      <h3 className="text-lg font-bold text-slate-900">
                        Tạo Tài Khoản Mới
                      </h3>
                      <p className="text-xs text-slate-500">
                        Tham gia cùng hàng ngàn độc giả của BookStore
                      </p>
                    </div>

                    {authError && (
                      <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-600 flex items-start space-x-2.5 animate-in fade-in">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
                        <span className="font-semibold leading-relaxed">{authError}</span>
                      </div>
                    )}

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Họ và tên *
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Nguyễn Văn A"
                        value={regName}
                        onChange={(e) => setRegName(e.target.value)}
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Địa chỉ Email *
                      </label>
                      <input
                        type="email"
                        required
                        placeholder="nguyenvana@gmail.com"
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Số điện thoại *
                      </label>
                      <input
                        type="tel"
                        required
                        placeholder="0912 345 678"
                        value={regPhone}
                        onChange={(e) => setRegPhone(e.target.value)}
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Mật khẩu *
                      </label>
                      <input
                        type="password"
                        required
                        placeholder="Tối thiểu 6 ký tự"
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Xác nhận mật khẩu *
                      </label>
                      <input
                        type="password"
                        required
                        placeholder="Nhập lại mật khẩu"
                        value={regConfirmPassword}
                        onChange={(e) => setRegConfirmPassword(e.target.value)}
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <button
                      type="submit"
                      className="w-full mt-2 py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-md transition-all flex items-center justify-center space-x-2"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>Đăng Ký Tài Khoản</span>
                    </button>

                    <p className="text-center text-xs text-slate-500 pt-2">
                      Đã có tài khoản?{" "}
                      <button
                        type="button"
                        onClick={() => {
                          setAuthError(null);
                          setAuthTab("login");
                        }}
                        className="text-blue-600 font-bold hover:underline"
                      >
                        Đăng nhập ngay
                      </button>
                    </p>
                  </form>
                ) : (
                  /* Form Quên mật khẩu & Đặt lại mật khẩu */
                  <div className="space-y-4 text-xs">
                    <div className="text-center mb-2">
                      <div className="w-12 h-12 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center mx-auto mb-2 shadow-inner">
                        <Key className="w-6 h-6" />
                      </div>
                      <h3 className="text-lg font-bold text-slate-900">
                        {forgotStep === 1 ? "Khôi Phục Mật Khẩu" : "Đặt Lại Mật Khẩu Mới"}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {forgotStep === 1
                          ? "Nhập Email hoặc SĐT đã đăng ký để nhận mã OTP xác thực"
                          : "Nhập mã OTP đã được tạo và thiết lập mật khẩu mới"}
                      </p>
                    </div>

                    {authError && (
                      <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-600 flex items-start space-x-2.5 animate-in fade-in">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
                        <span className="font-semibold leading-relaxed">{authError}</span>
                      </div>
                    )}

                    {forgotMessage && (
                      <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-700 space-y-1 animate-in fade-in">
                        <div className="flex items-center space-x-2 font-bold">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>Thông báo từ hệ thống:</span>
                        </div>
                        <p className="leading-relaxed pl-6">{forgotMessage}</p>
                      </div>
                    )}

                    {forgotStep === 1 ? (
                      <form onSubmit={handleRequestForgotOtp} className="space-y-3">
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            Email hoặc Số điện thoại *
                          </label>
                          <div className="relative">
                            <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              required
                              placeholder="nguyenvana@gmail.com hoặc 0905123456"
                              value={forgotEmailOrPhone}
                              onChange={(e) => {
                                setForgotEmailOrPhone(e.target.value);
                                if (authError) setAuthError(null);
                              }}
                              className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={forgotLoading}
                          className="w-full py-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold shadow-md transition-all flex items-center justify-center space-x-2"
                        >
                          <Key className="w-4 h-4" />
                          <span>{forgotLoading ? "Đang gửi yêu cầu..." : "Gửi Mã Xác Thực OTP"}</span>
                        </button>

                        <div className="pt-2 text-center">
                          <button
                            type="button"
                            onClick={() => {
                              setAuthError(null);
                              setAuthTab("login");
                            }}
                            className="text-slate-500 hover:text-blue-600 font-semibold"
                          >
                            &larr; Quay lại đăng nhập
                          </button>
                        </div>
                      </form>
                    ) : (
                      <form onSubmit={handleResetPasswordSubmit} className="space-y-3">
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            Mã xác thực OTP (6 chữ số) *
                          </label>
                          <input
                            type="text"
                            required
                            maxLength={6}
                            placeholder="Nhập 6 số OTP (Ví dụ: 123456)"
                            value={forgotOtp}
                            onChange={(e) => {
                              setForgotOtp(e.target.value);
                              if (authError) setAuthError(null);
                            }}
                            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono tracking-widest text-center text-sm font-bold"
                          />
                        </div>

                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            Mật khẩu mới (tối thiểu 6 ký tự) *
                          </label>
                          <div className="relative">
                            <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                            <input
                              type={showForgotNewPassword ? "text" : "password"}
                              required
                              placeholder="••••••••"
                              value={forgotNewPassword}
                              onChange={(e) => {
                                setForgotNewPassword(e.target.value);
                                if (authError) setAuthError(null);
                              }}
                              className="w-full pl-10 pr-10 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                            <button
                              type="button"
                              onClick={() => setShowForgotNewPassword(!showForgotNewPassword)}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-600"
                            >
                              {showForgotNewPassword ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            Xác nhận mật khẩu mới *
                          </label>
                          <input
                            type="password"
                            required
                            placeholder="Nhập lại mật khẩu mới"
                            value={forgotConfirmPassword}
                            onChange={(e) => {
                              setForgotConfirmPassword(e.target.value);
                              if (authError) setAuthError(null);
                            }}
                            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </div>

                        <button
                          type="submit"
                          disabled={forgotLoading}
                          className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold shadow-md transition-all flex items-center justify-center space-x-2"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{forgotLoading ? "Đang xử lý..." : "Xác Nhận Đổi Mật Khẩu"}</span>
                        </button>

                        <div className="flex items-center justify-between pt-2 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setForgotStep(1);
                              setAuthError(null);
                            }}
                            className="text-blue-600 hover:underline font-semibold"
                          >
                            Gửi lại mã OTP
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAuthError(null);
                              setAuthTab("login");
                            }}
                            className="text-slate-500 hover:text-slate-800"
                          >
                            Quay lại đăng nhập
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* USER ORDERS HISTORY MODAL */}
        {isOrdersModalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-xl w-full max-h-[85vh] overflow-y-auto shadow-lg border border-slate-200 p-6 animate-in fade-in zoom-in-95">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
                <div className="flex items-center space-x-2">
                  <Package className="w-5 h-5 text-blue-600" />
                  <h3 className="text-base font-bold text-slate-900">
                    Lịch Sử Đơn Hàng ({orders.length})
                  </h3>
                </div>
                <button
                  onClick={() => setIsOrdersModalOpen(false)}
                  className="text-slate-500 hover:text-slate-600 p-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {orders.length === 0 ? (
                <div className="text-center py-10 text-slate-500">
                  <Package className="w-12 h-12 stroke-1 mx-auto mb-2 text-slate-300" />
                  <p className="text-xs font-semibold text-slate-600">Bạn chưa có đơn hàng nào</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Hãy thêm sản phẩm vào giỏ hàng và hoàn tất đặt hàng nhé!
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {orders.map((ord) => (
                    <div
                      key={ord.id}
                      className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold font-mono text-blue-600">#{ord.id}</span>
                        <span className="px-2.5 py-0.5 bg-amber-100 text-amber-800 rounded-full font-bold text-xs">
                          {ord.status}
                        </span>
                      </div>

                      <div className="divide-y divide-slate-200/60">
                        {ord.items.map((item) => (
                          <div key={item.product.id} className="py-1.5 flex justify-between">
                            <span className="text-slate-700">
                              {item.quantity}x {item.product.name}
                            </span>
                            <span className="font-semibold text-slate-900">
                              {formatVND(item.product.price * item.quantity)}
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="pt-2 border-t border-slate-200 flex justify-between items-center text-xs">
                        <span className="text-slate-500">Ngày đặt: {ord.date}</span>
                        <span className="font-extrabold text-red-600 text-sm">
                          {formatVND(ord.totalAmount)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Checkout Modal */}
        {isCheckoutOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-lg border border-slate-200 p-6 sm:p-8 animate-in fade-in zoom-in-95">
              {cart.length === 0 && !orderSuccess ? (
                <div className="text-center py-8 space-y-4">
                  <div className="w-16 h-16 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center mx-auto shadow-inner">
                    <ShoppingBag className="w-8 h-8" />
                  </div>
                  <h3 className="text-xl font-bold text-slate-800">
                    Giỏ hàng của bạn đang trống
                  </h3>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto">
                    Bạn chưa có sản phẩm nào trong giỏ hàng hoặc đơn hàng trước đó đã được tạo thành công.
                  </p>
                  <div className="flex justify-center space-x-3 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsCheckoutOpen(false);
                        switchTab("orders");
                      }}
                      className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors"
                    >
                      Xem đơn hàng
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsCheckoutOpen(false);
                        switchTab("products");
                      }}
                      className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-all shadow-md"
                    >
                      Khám phá sách ngay
                    </button>
                  </div>
                </div>
              ) : !orderSuccess ? (
                <form onSubmit={handleCheckoutSubmit} className="space-y-5">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div>
                      <h3 className="text-lg font-bold text-slate-900">
                        Thông Tin Giao Hàng &amp; Thanh Toán
                      </h3>
                      <p className="text-xs text-slate-500">
                        Vui lòng nhập thông tin chính xác để nhận hàng nhanh nhất
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsCheckoutOpen(false)}
                      className="text-slate-500 hover:text-slate-600 p-1"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Họ và tên người nhận *
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Nguyễn Văn A"
                        value={customerInfo.fullName}
                        onChange={(e) =>
                          setCustomerInfo({
                            ...customerInfo,
                            fullName: e.target.value,
                          })
                        }
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Số điện thoại nhận hàng *
                      </label>
                      <input
                        type="tel"
                        required
                        placeholder="0912 345 678"
                        value={customerInfo.phone}
                        onChange={(e) =>
                          setCustomerInfo({
                            ...customerInfo,
                            phone: e.target.value,
                          })
                        }
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block font-semibold text-slate-700">
                          Địa chỉ nhận hàng chi tiết *
                        </label>
                        {currentUser?.address && customerInfo.address !== currentUser.address && (
                          <button
                            type="button"
                            onClick={() =>
                              setCustomerInfo({
                                ...customerInfo,
                                address: currentUser.address || "",
                              })
                            }
                            className="text-[11px] text-blue-600 hover:text-blue-700 font-bold hover:underline flex items-center space-x-1"
                          >
                            <MapPin className="w-3 h-3 inline" />
                            <span>Lấy địa chỉ mặc định</span>
                          </button>
                        )}
                      </div>

                      {/* Thanh sổ xuống (Dropdown) chọn địa chỉ mà khách hàng đã từng nhập trước đây */}
                      {(() => {
                        const set = new Set<string>();
                        if (currentUser?.address && currentUser.address.trim()) {
                          set.add(currentUser.address.trim());
                        }
                        try {
                          if (currentUser?.id) {
                            const key = `bookstore_saved_addresses_${currentUser.id}`;
                            const stored: string[] = JSON.parse(localStorage.getItem(key) || "[]");
                            stored.forEach((a) => {
                              if (a && a.trim()) set.add(a.trim());
                            });
                          }
                        } catch {}
                        orders.forEach((o) => {
                          if (
                            currentUser &&
                            (o.userId === currentUser.id || o.userEmail === currentUser.email) &&
                            o.customerInfo?.address
                          ) {
                            const addr = o.customerInfo.address.trim();
                            if (addr) set.add(addr);
                          }
                        });
                        const addrList = Array.from(set);

                        return (
                          <>
                            {addrList.length > 0 && (
                              <div className="mb-2">
                                <select
                                  value={addrList.includes(customerInfo.address) ? customerInfo.address : ""}
                                  onChange={(e) => {
                                    if (e.target.value) {
                                      setCustomerInfo({
                                        ...customerInfo,
                                        address: e.target.value,
                                      });
                                    }
                                  }}
                                  className="w-full px-3 py-2 bg-blue-50/70 border border-blue-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer shadow-xs"
                                >
                                  <option value="">
                                    -- Chọn địa chỉ đã từng nhập trước đây ({addrList.length} địa chỉ) --
                                  </option>
                                  {addrList.map((addr, idx) => (
                                    <option key={idx} value={addr}>
                                      📍 {addr === currentUser?.address ? `[Hồ sơ mặc định] ${addr}` : addr}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            {/* Gợi ý chọn nhanh nơi ở */}
                            <div className="mb-2 flex flex-wrap items-center gap-1">
                              <span className="text-[11px] font-semibold text-slate-500">Chọn nơi ở:</span>
                              {["Đà Nẵng", "Hà Nội", "TP. Hồ Chí Minh", "Cần Thơ", "Hải Phòng", "Huế"].map((city) => (
                                <button
                                  key={city}
                                  type="button"
                                  onClick={() => {
                                    if (
                                      !customerInfo.address ||
                                      ["Đà Nẵng", "Hà Nội", "TP. Hồ Chí Minh", "Cần Thơ", "Hải Phòng", "Huế"].includes(
                                        customerInfo.address.trim()
                                      )
                                    ) {
                                      setCustomerInfo({ ...customerInfo, address: city });
                                    } else if (!customerInfo.address.includes(city)) {
                                      setCustomerInfo({
                                        ...customerInfo,
                                        address: `${customerInfo.address.trim()}, ${city}`,
                                      });
                                    }
                                  }}
                                  className={`text-[11px] px-2 py-0.5 rounded-lg border font-medium transition-all ${
                                    customerInfo.address.includes(city)
                                      ? "bg-blue-600 text-white border-blue-600 shadow-xs"
                                      : "bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200"
                                  }`}
                                >
                                  {city}
                                </button>
                              ))}
                            </div>
                          </>
                        );
                      })()}

                      <input
                        type="text"
                        required
                        placeholder="Số nhà, tên đường, phường/xã, quận/huyện, tỉnh/thành phố"
                        value={customerInfo.address}
                        onChange={(e) =>
                          setCustomerInfo({
                            ...customerInfo,
                            address: e.target.value,
                          })
                        }
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <label className="block font-bold text-slate-800 text-xs sm:text-sm">
                          Phương thức thanh toán
                        </label>
                        <span className="text-xs sm:text-xs text-blue-600 font-semibold bg-blue-50 px-2 py-0.5 rounded-full border border-blue-100 flex items-center space-x-1">
                          <ShieldCheck className="w-3 h-3 text-blue-600 inline mr-0.5" />
                          <span>Bảo mật 100%</span>
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-1">
                        {/* 1. Chuyển khoản VietQR MBBank (Tài khoản CAO DINH BAO) */}
                        <label
                          className={`relative border-2 rounded-2xl p-3 flex items-start space-x-3 cursor-pointer transition-all duration-200 select-none ${
                            customerInfo.paymentMethod === "banking"
                              ? "border-blue-600 bg-blue-50/70 shadow-md ring-2 ring-blue-500/20"
                              : "border-slate-200 bg-white hover:border-blue-300 hover:bg-slate-50/60"
                          }`}
                        >
                          <input
                            type="radio"
                            name="paymentMethod"
                            value="banking"
                            checked={customerInfo.paymentMethod === "banking"}
                            onChange={(e) =>
                              setCustomerInfo({
                                ...customerInfo,
                                paymentMethod: e.target.value,
                              })
                            }
                            className="mt-1 text-blue-600 focus:ring-blue-500"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-1.5">
                                <CreditCard className="w-4 h-4 text-blue-700" />
                                <span className="font-black text-xs text-blue-900">VietQR MBBank</span>
                              </div>
                              <span className="text-xs font-black bg-gradient-to-r from-amber-400 to-yellow-400 text-slate-900 px-1.5 py-0.5 rounded-md shadow-xs">
                                Khuyên dùng ⭐
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-slate-700 mt-1 truncate">
                              CAO DINH BAO
                            </p>
                            <p className="text-xs text-slate-500">
                              0347934359 • Quét QR nhanh
                            </p>
                          </div>
                        </label>

                        {/* 2. Cổng thanh toán VNPAY */}
                        <label
                          className={`relative border-2 rounded-2xl p-3 flex items-start space-x-3 cursor-pointer transition-all duration-200 select-none ${
                            customerInfo.paymentMethod === "vnpay"
                              ? "border-sky-600 bg-sky-50/70 shadow-md ring-2 ring-sky-500/20"
                              : "border-slate-200 bg-white hover:border-sky-300 hover:bg-slate-50/60"
                          }`}
                        >
                          <input
                            type="radio"
                            name="paymentMethod"
                            value="vnpay"
                            checked={customerInfo.paymentMethod === "vnpay"}
                            onChange={(e) =>
                              setCustomerInfo({
                                ...customerInfo,
                                paymentMethod: e.target.value,
                              })
                            }
                            className="mt-1 text-sky-600 focus:ring-sky-500"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-1.5">
                                <QrCode className="w-4 h-4 text-sky-700" />
                                <span className="font-black text-xs text-sky-900">VNPAY-QR</span>
                              </div>
                              <span className="text-xs font-bold bg-sky-100 text-sky-800 px-1.5 py-0.5 rounded-md">
                                Cổng VNPAY
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-slate-700 mt-1">
                              40+ App Ngân Hàng
                            </p>
                            <p className="text-xs text-slate-500">
                              VCB, BIDV, Agribank...
                            </p>
                          </div>
                        </label>

                        {/* 3. Ví điện tử MoMo */}
                        <label
                          className={`relative border-2 rounded-2xl p-3 flex items-start space-x-3 cursor-pointer transition-all duration-200 select-none ${
                            customerInfo.paymentMethod === "momo"
                              ? "border-[#a50064] bg-pink-50/70 shadow-md ring-2 ring-pink-500/20"
                              : "border-slate-200 bg-white hover:border-pink-300 hover:bg-slate-50/60"
                          }`}
                        >
                          <input
                            type="radio"
                            name="paymentMethod"
                            value="momo"
                            checked={customerInfo.paymentMethod === "momo"}
                            onChange={(e) =>
                              setCustomerInfo({
                                ...customerInfo,
                                paymentMethod: e.target.value,
                              })
                            }
                            className="mt-1 text-[#a50064] focus:ring-pink-500"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-1.5">
                                <Wallet className="w-4 h-4 text-[#a50064]" />
                                <span className="font-black text-xs text-[#a50064]">Ví MoMo</span>
                              </div>
                              <span className="text-xs font-bold bg-pink-100 text-[#a50064] px-1.5 py-0.5 rounded-md">
                                Siêu tốc
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-slate-700 mt-1">
                              Quét App MoMo
                            </p>
                            <p className="text-xs text-slate-500">
                              Xác nhận giao dịch tức thì
                            </p>
                          </div>
                        </label>

                        {/* 4. Tiền mặt COD */}
                        <label
                          className={`relative border-2 rounded-2xl p-3 flex items-start space-x-3 cursor-pointer transition-all duration-200 select-none ${
                            customerInfo.paymentMethod === "cod"
                              ? "border-emerald-600 bg-emerald-50/70 shadow-md ring-2 ring-emerald-500/20"
                              : "border-slate-200 bg-white hover:border-emerald-300 hover:bg-slate-50/60"
                          }`}
                        >
                          <input
                            type="radio"
                            name="paymentMethod"
                            value="cod"
                            checked={customerInfo.paymentMethod === "cod"}
                            onChange={(e) =>
                              setCustomerInfo({
                                ...customerInfo,
                                paymentMethod: e.target.value,
                              })
                            }
                            className="mt-1 text-emerald-600 focus:ring-emerald-500"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-1.5">
                                <Truck className="w-4 h-4 text-emerald-600" />
                                <span className="font-black text-xs text-emerald-900">COD Tiền mặt</span>
                              </div>
                              <span className="text-xs font-bold bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded-md">
                                Nhận hàng
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-slate-700 mt-1">
                              Thanh toán khi nhận
                            </p>
                            <p className="text-xs text-slate-500">
                              Kiểm tra sách trước khi trả
                            </p>
                          </div>
                        </label>
                      </div>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Ghi chú đơn hàng (nếu có)
                      </label>
                      <textarea
                        rows={2}
                        placeholder="Giao giờ hành chính, gọi trước khi giao..."
                        value={customerInfo.note}
                        onChange={(e) =>
                          setCustomerInfo({
                            ...customerInfo,
                            note: e.target.value,
                          })
                        }
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 flex items-center justify-between">
                    <span className="text-xs text-slate-600 font-medium">
                      Tổng tiền thanh toán:
                    </span>
                    <span className="text-lg font-black text-red-600">
                      {formatVND(finalTotal)}
                    </span>
                  </div>

                  <div className="flex space-x-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setIsCheckoutOpen(false)}
                      className="px-4 py-2.5 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-100 transition-colors"
                    >
                      Quay lại
                    </button>
                    <button
                      type="submit"
                      disabled={isSubmittingOrder}
                      className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold shadow-md transition-all flex items-center justify-center space-x-2 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{isSubmittingOrder ? "Đang xử lý đơn hàng..." : "Xác Nhận Đặt Hàng"}</span>
                    </button>
                  </div>
                </form>
              ) : (
                <div className="text-center py-6 space-y-4">
                  <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto shadow-inner">
                    <CheckCircle2 className="w-10 h-10" />
                  </div>
                  <h3 className="text-2xl font-black text-slate-900">
                    Đặt Hàng Thành Công!
                  </h3>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    Cảm ơn bạn{" "}
                    <strong className="text-slate-800">
                      {customerInfo.fullName}
                    </strong>{" "}
                    đã mua sắm tại BookStore. Đơn hàng của bạn đang được xử lý.
                  </p>

                  <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 text-xs text-left space-y-2 font-mono">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Mã đơn hàng:</span>
                      <span className="font-bold text-blue-600">
                        {currentOrderId}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Số điện thoại:</span>
                      <span className="text-slate-800">{customerInfo.phone}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Địa chỉ:</span>
                      <span className="text-slate-800 truncate max-w-[200px]">
                        {customerInfo.address}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Hình thức:</span>
                      <span className="text-slate-800 uppercase">
                        {customerInfo.paymentMethod}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {/* Nút Xem & In Hóa Đơn Bán Lẻ */}
                    <button
                      type="button"
                      onClick={() => {
                        const found = orders.find((o) => o.id === currentOrderId);
                        if (found) {
                          setSelectedInvoiceOrder(found);
                        } else {
                          // Nếu đơn mới vừa tạo, tạo đối tượng tạm thời để in ngay
                          setSelectedInvoiceOrder({
                            id: currentOrderId,
                            date: new Date().toLocaleDateString("vi-VN"),
                            items: [...cart],
                            totalAmount: finalTotal,
                            paymentMethod: customerInfo.paymentMethod,
                            status: "Đang xử lý",
                            customerInfo: { ...customerInfo },
                          });
                        }
                      }}
                      className="w-full py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-xs font-bold transition-colors flex items-center justify-center space-x-2 cursor-pointer shadow-xs"
                    >
                      <Printer className="w-4 h-4 text-blue-600" />
                      <span>Xem &amp; In Hóa Đơn Mua Sách (PDF)</span>
                    </button>

                    <button
                      onClick={() => {
                        setIsCheckoutOpen(false);
                        setOrderSuccess(false);
                      }}
                      className="w-full py-3 bg-slate-900 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      Tiếp Tục Mua Sắm
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* MODAL THANH TOÁN VIETQR */}
        <React.Suspense fallback={null}>
        <PaymentQRModal
          isOpen={isPaymentQROpen}
          onClose={() => {
            setIsPaymentQROpen(false);
            switchTab("orders");
            showToast("Đơn hàng đã được lưu. Bạn có thể quét mã thanh toán trong mục Đơn Hàng bất cứ lúc nào!");
          }}
          orderId={currentOrderId}
          totalAmount={paymentOrderTotal || finalTotal}
          customerName={customerInfo.fullName}
          onConfirmPaid={async () => {
            const targetId = currentOrderId;
            setIsPaymentQROpen(false);

            const targetOrder = orders.find((o) => o.id === targetId);
            const currentStatus = targetOrder?.status || "Chờ xác nhận";

            const updated = orders.map((o) =>
              o.id === targetId ? { ...o, isPaid: true, paymentMethod: "banking" } : o
            );
            setOrders(updated);
            try {
              localStorage.setItem("bookstore_orders", JSON.stringify(updated));
            } catch {}

            try {
              await api.updateOrderStatus(targetId, currentStatus, {
                isPaid: true,
                paymentMethod: "banking",
              });
            } catch (err) {
              console.error("Lỗi khi lưu thanh toán QR lên server:", err);
            }

            try {
              const channel = new BroadcastChannel("bookstore_orders_sync");
              channel.postMessage({
                type: "ORDER_STATUS_UPDATED",
                orderId: targetId,
                status: currentStatus,
                orders: updated,
              });
              channel.close();
            } catch {}

            switchTab("orders");
            showToast("Xác nhận chuyển khoản thành công! Đơn hàng đã được đánh dấu ĐÃ THANH TOÁN.");
            refreshOrders(orders.length > 0);
          }}
        />

        {/* MODAL GIẢ LẬP CỔNG THANH TOÁN VNPAY & VÍ MOMO (SANDBOX) */}
        <PaymentSimulatorModal
          isOpen={isPaymentSimulatorOpen}
          method={simulatorMethod}
          amount={paymentOrderTotal || finalTotal}
          orderId={currentOrderId}
          onClose={() => {
            setIsPaymentSimulatorOpen(false);
            switchTab("orders");
            showToast("Đơn hàng đã được lưu. Bạn có thể bấm 'Đổi phương thức thanh toán' trong mục Đơn Hàng bất cứ lúc nào!");
          }}
          onSuccess={async () => {
            const targetId = currentOrderId;
            const methodUsed = simulatorMethod;
            setIsPaymentSimulatorOpen(false);

            const targetOrder = orders.find((o) => o.id === targetId);
            const currentStatus = targetOrder?.status || "Chờ xác nhận";

            const updated = orders.map((o) =>
              o.id === targetId ? { ...o, isPaid: true, paymentMethod: methodUsed } : o
            );
            setOrders(updated);
            try {
              localStorage.setItem("bookstore_orders", JSON.stringify(updated));
            } catch {}

            try {
              await api.updateOrderStatus(targetId, currentStatus, {
                isPaid: true,
                paymentMethod: methodUsed,
              });
            } catch (err) {
              console.error("Lỗi khi lưu thanh toán giả lập lên server:", err);
            }

            try {
              const channel = new BroadcastChannel("bookstore_orders_sync");
              channel.postMessage({
                type: "ORDER_STATUS_UPDATED",
                orderId: targetId,
                status: currentStatus,
                orders: updated,
              });
              channel.close();
            } catch {}

            switchTab("orders");
            showToast(
              `Thanh toán qua ${
                methodUsed === "vnpay" ? "VNPAY-QR" : "Ví MoMo"
              } thành công! Đơn hàng đã được đánh dấu ĐÃ THANH TOÁN.`
            );
            refreshOrders(orders.length > 0);
          }}
        />

        {/* MODAL CHUYỂN ĐỔI PHƯƠNG THỨC THANH TOÁN (VIETQR, VNPAY, MOMO, COD) */}
        <PaymentMethodSwitchModal
          isOpen={Boolean(switchMethodOrder)}
          order={switchMethodOrder}
          onClose={() => setSwitchMethodOrder(null)}
          onSelectMethod={handleSwitchPaymentMethod}
        />

        {/* MODAL IN HÓA ĐƠN BÁN LẺ (RETAIL INVOICE VIEWER & PRINT) */}
        <InvoiceModal
          isOpen={Boolean(selectedInvoiceOrder)}
          order={selectedInvoiceOrder}
          onClose={() => setSelectedInvoiceOrder(null)}
        />
        </React.Suspense>
      </div>

      {/* Footer Nhà Sách Cao Cấp 4 Cột */}
      <footer className="bg-slate-900 text-slate-300 mt-16 text-xs border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8 mb-10">
            {/* Cột 1: Thông Tin Thương Hiệu */}
            <div className="space-y-4">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-600 flex items-center justify-center text-white font-bold shadow-xs">
                  <BookOpen className="w-5 h-5" />
                </div>
                <span className="font-black text-xl text-white tracking-tight">
                  <span className="text-blue-400">Book</span>Store
                </span>
              </div>
              <p className="text-slate-200 leading-relaxed text-xs">
                Nhà sách trực tuyến uy tín hàng đầu. Sứ mệnh lan tỏa tri thức và văn hóa đọc đến mọi độc giả Việt Nam với 100% sách thật chuẩn bản quyền Nhà xuất bản.
              </p>
              <div className="pt-1 space-y-1 text-slate-300 text-xs">
                <p className="flex items-center space-x-1.5">
                  <MapPin className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  <span>33 Xô Viết Nghệ Tĩnh, Quận Cẩm Lệ, Đà Nẵng</span>
                </p>
                <p className="flex items-center space-x-1.5">
                  <Phone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Hotline: <strong className="text-white">1900 8888</strong> &bull; 0905 123 456</span>
                </p>
                <p className="flex items-center space-x-1.5">
                  <Mail className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  <span>contact@bookstore.vn</span>
                </p>
              </div>
            </div>

            {/* Cột 2: Danh Mục Sách Bestseller */}
            <div>
              <h4 className="font-bold text-white text-sm mb-3.5 pb-1 border-b border-slate-800 flex items-center space-x-1.5">
                <span>📚</span>
                <span>Danh Mục Sách Hay</span>
              </h4>
              <ul className="space-y-2 text-slate-300 text-xs">
                {dynamicCategories.filter((c) => c !== "Tất cả").slice(0, 7).map((cat) => (
                  <li key={cat}>
                    <button
                      onClick={() => {
                        setSelectedCategory(cat);
                        switchTab("products");
                        const el = document.getElementById("product-grid");
                        el?.scrollIntoView({ behavior: "smooth" });
                      }}
                      className="hover:text-amber-300 transition-colors flex items-center space-x-1.5"
                    >
                      <span className="text-slate-500">&rsaquo;</span>
                      <span>{cat}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            {/* Cột 3: Chính Sách & Cam Kết Độc Quyền */}
            <div>
              <h4 className="font-bold text-white text-sm mb-3.5 pb-1 border-b border-slate-800 flex items-center space-x-1.5">
                <span>🛡️</span>
                <span>Chính Sách &amp; Hỗ Trợ</span>
              </h4>
              <ul className="space-y-2.5 text-slate-300 text-xs">
                <li className="flex items-start space-x-2">
                  <Truck className="w-3.5 h-3.5 text-blue-400 shrink-0 mt-0.5" />
                  <span>Mã FREESHIP toàn quốc cho mọi đơn hàng</span>
                </li>
                <li className="flex items-start space-x-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>100% Sách thật chuẩn NXB, bồi hoàn 200% nếu sách lậu</span>
                </li>
                <li className="flex items-start space-x-2">
                  <RotateCcw className="w-3.5 h-3.5 text-blue-400 shrink-0 mt-0.5" />
                  <span>Đổi trả sách miễn phí trong 7 ngày do lỗi in ấn</span>
                </li>
                <li className="flex items-start space-x-2">
                  <Bookmark className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                  <span>Tặng kèm bookmark độc quyền &amp; bọc sách plastic free</span>
                </li>
              </ul>
            </div>

            {/* Cột 4: Đối Tác Xuất Bản & Thanh Toán */}
            <div className="space-y-4">
              <div>
                <h4 className="font-bold text-white text-sm mb-3 pb-1 border-b border-slate-800 flex items-center space-x-1.5">
                  <span>🏛️</span>
                  <span>Nhà Xuất Bản Đối Tác</span>
                </h4>
                <div className="flex flex-wrap gap-1.5 text-xs font-bold">
                  <span className="bg-slate-800 border border-slate-700 px-2.5 py-1 rounded-lg text-slate-300">NXB Trẻ</span>
                  <span className="bg-slate-800 border border-slate-700 px-2.5 py-1 rounded-lg text-slate-300">Kim Đồng</span>
                  <span className="bg-slate-800 border border-slate-700 px-2.5 py-1 rounded-lg text-slate-300">Nhã Nam</span>
                  <span className="bg-slate-800 border border-slate-700 px-2.5 py-1 rounded-lg text-slate-300">First News</span>
                </div>
              </div>

              <div>
                <h4 className="font-bold text-white text-xs mb-2">
                  Phương Thức Thanh Toán Linh Hoạt
                </h4>
                <div className="flex flex-wrap gap-1.5 text-xs font-bold">
                  <span className="bg-blue-900/60 text-blue-300 border border-blue-800 px-2 py-0.5 rounded-md">VietQR</span>
                  <span className="bg-red-900/60 text-rose-300 border border-red-800 px-2 py-0.5 rounded-md">VNPAY</span>
                  <span className="bg-pink-900/60 text-pink-300 border border-pink-800 px-2 py-0.5 rounded-md">MoMo</span>
                  <span className="bg-slate-800 text-slate-300 border border-slate-700 px-2 py-0.5 rounded-md">Tiền Mặt (COD)</span>
                </div>
              </div>
            </div>
          </div>

          {/* Dòng Bản Quyền Cuối Trang - Độ tương phản cao chuẩn WCAG AAA (LOW CONTRAST TEXT) */}
          <div className="border-t border-slate-800/80 pt-6 flex flex-col sm:flex-row items-center justify-between text-xs text-slate-300 gap-2">
            <p className="text-slate-200 font-medium">&copy; {new Date().getFullYear()} BookStore &bull; Hệ Thống Nhà Sách Trực Tuyến &amp; Tri Thức Số.</p>
            <div className="flex items-center space-x-3 text-slate-300">
              <a
                href="/terms"
                onClick={(e) => {
                  e.preventDefault();
                  switchTab("terms");
                }}
                className="hover:text-blue-300 transition-colors"
              >
                Điều khoản
              </a>
              <span>&bull;</span>
              <a
                href="/privacy"
                onClick={(e) => {
                  e.preventDefault();
                  switchTab("privacy");
                }}
                className="hover:text-blue-300 transition-colors"
              >
                Bảo mật
              </a>
              <span>&bull;</span>
              <button
                onClick={() => switchTab("admin")}
                className="hover:text-blue-300 transition-colors flex items-center space-x-1 text-slate-300"
                title="Truy cập Cổng Quản Trị Hệ Thống"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-blue-400" />
                <span>Cổng Quản Trị Admin</span>
              </button>
              <span>&bull;</span>
              <p className="flex items-center space-x-2">
                <span>Đại học Đông Á &bull; Khoa Công Nghệ Thông Tin</span>
                <span>&bull;</span>
                <span className="text-emerald-400 font-mono">React 18 &bull; Vite</span>
              </p>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
