# TODO & Changelog — Brumby's Bakery Order Manager

## TODO (Tiến độ thực hiện)

- [x] Khảo sát yêu cầu nghiệp vụ (English UI, Mobile-First, Order_No tự tăng, Excel DB, Staff Mode & Baker Mode).
- [x] Kiểm tra truy xuất thực tế danh sách bánh & bảng màu chính thức từ `brumbys.com.au` (104 sản phẩm / 9 danh mục).
- [x] Thiết kế flowchart luồng hoạt động của ứng dụng.
- [x] Tạo file Excel database mẫu (`orders_database.xlsx`) gồm 2 sheet `Orders` & `Order_Items`.
- [x] Khởi tạo bộ tài liệu luật & quy trình (`PROJECT_RULES.md`, `WORKFLOW_PROCESS.md`, `CHANGELOG_AND_TODO.md`).
- [x] Thiết kế 5 màn hình Mobile-First UI trên Figma (`https://www.figma.com/design/VK18cCDlOSr4anAP7TF3nM`).
- [x] Tạo `products.js` chứa toàn bộ 103 sản phẩm Brumby's Bakery trích xuất từ website chính thức (`brumbys.com.au`).
- [x] Xây dựng `index.html` & `styles.css` chuẩn Mobile-First theo theme Brumby's Bakery (có bản in A4 `@media print`).
- [x] Lập trình `app.js` (New Order + gợi ý tự động, Orders Staff/Baker Mode, Products Add/Search/Delete, Excel DB Export/Import & Print Daily Sheet).
- [x] Kiểm thử toàn diện trên trình duyệt (viewport di động `390×844`) — 0 lỗi console, toàn bộ luồng PASS.

---

## Changelog

### 2026-12-09
- **Niimbot B1 Label Printing & QR Deep-Link**: Thêm module `niimbot-label.js` vẽ tem nhiệt 203 DPI chuẩn **50×50 mm** (hỗ trợ cả 50×30mm & 50×80mm, chọn số bản `BAG 1 OF 2`), tích hợp in trực tiếp qua **Web Bluetooth (`@mmote/niimbluelib`)**, xuất/chia sẻ ảnh PNG cho app NIIMBOT trên iPhone, in hàng loạt theo ngày (**Batch Print Labels**), và quét **QR Code (`?order=ORD-xxxx`)** tự động mở thẳng Popup Picking của đúng đơn hàng.

### 2026-12-07
- **Payment & Store Rules**: Thêm chọn trạng thái **Paid / Not Paid** và **Order Value (\$)**; chặn lưu nếu đơn **> \$30** chưa Paid, và hiện hộp thoại Yes/No xác nhận duyệt của **Supervisor / Team Leader** + chịu trách nhiệm cho đơn trước **8:30 AM**.
- **3-Step Picking Workflow & Edit Order**: Thêm 3 sub-tab dạng mũi tên nối liền (**All Orders** ➔ **Picking** ➔ **Ready**) với trạng thái màu **Cam** (chưa pick đủ) → **Xanh lá** (đã pick xong), danh sách Picking chỉ hiện món còn thiếu để dễ nhìn, popup chi tiết đơn để tick từng món & đổi Paid/Not Paid, và nút **Edit** chỉnh sửa trực tiếp mọi đơn hàng.

### 2026-12-05
- **Staff Dropdown**: Chuyển trường `Order Taken By` sang thanh đổ xuống (`<select>`) chứa toàn bộ 16 nhân viên từ `roster.happyrolly` (`Service Staff`, `Store Owners`, `Bakery Staff`) + tùy chọn `Other`.
- **App Release v1.0**: Hoàn thiện ứng dụng `index.html`, `styles.css`, `products.js` (103 sản phẩm Brumby's Bakery), `app.js` theo đúng 5 màn hình Figma; kiểm thử đạt 100% ở kích thước di động `390×844`.
- **UI Design**: Thiết kế 5 màn hình Mobile-First trên Figma (`Brumby's Bakery Order Manager — Mobile UI`).
- **Docs**: Tạo `PROJECT_RULES.md`, `WORKFLOW_PROCESS.md`, và `CHANGELOG_AND_TODO.md` để lưu toàn bộ quy tắc và quy trình dự án.
- **Database**: Tạo file mẫu `orders_database.xlsx` (6 đơn mẫu, 17 dòng bánh, phân bố trước và sau 11:00 AM).
- **Research**: Xác nhận truy xuất thành công 104 sản phẩm từ `brumbys.com.au` và bảng màu chính thức (`#436026`, `#8A946B`, `#F7F5F0`, `#231F20`).
