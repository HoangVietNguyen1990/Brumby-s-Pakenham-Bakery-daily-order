# Project Rules — Brumby's Bakery Order Manager

Tài liệu này quy định các **luật bắt buộc** về nghiệp vụ, dữ liệu, giao diện và kỹ thuật trong suốt quá trình xây dựng và bảo trì ứng dụng **Brumby's Bakery Order Manager**.

---

## 1. Phạm vi & Ngôn ngữ (Scope & Language)
- **Ngôn ngữ hiển thị trên app & file Excel**: **100% Tiếng Anh (English)** (tiêu đề, nhãn ô nhập, nút bấm, thông báo lỗi, tên sheet và tên cột trong file `.xlsx`).
- **Môi trường hoạt động chính**: **Điện thoại di động (Mobile-First)** — tối ưu cho iOS Safari và Android Chrome, đồng thời vẫn hiển thị gọn gàng trên tablet/desktop.
- **Kiến trúc triển khai**: Ứng dụng web thuần **HTML / CSS / JavaScript** (không cần cài server), mở chạy trực tiếp trên trình duyệt và hỗ trợ **Add to Home Screen**.

---

## 2. Luật Giao diện & Theme màu (UI/UX & Brand Theme)
Áp dụng bảng màu chính thức trích xuất từ website **Brumby's Bakery** (`brumbys.com.au`):

| Vai trò | Mã màu | Mô tả sử dụng |
|---|---|---|
| **Primary Brand Green** | `#436026` | Header, nút hành động chính (`Save Order`), tab đang chọn |
| **Secondary Sage** | `#8A946B` | Nhãn danh mục bánh, nút phụ, viền nhấn |
| **Warm Cream / Flour** | `#F7F5F0` | Màu nền tổng thể dịu mắt |
| **Surface White** | `#FFFFFF` | Nền thẻ đơn hàng, ô nhập liệu |
| **Deep Charcoal** | `#231F20` | Văn bản chính độ tương phản cao |
| **Golden Crust Accent** | `#C98A1E` | Mốc **Before 11:00 AM**, chấm thông báo chưa xuất Excel |
| **Danger / Error** | `#C0392B` | Cảnh báo thiếu dữ liệu, nút xóa dòng |

### Quy tắc Mobile-First bắt buộc
1. **Chống tự động phóng to trên iOS**: Tất cả các ô `<input>`, `<select>`, `<textarea>` bắt buộc có cỡ chữ `>= 16px`.
2. **Kích thước vùng chạm (Tap Target)**: Các nút bấm chính, tab điều hướng và mục trong danh sách chọn bánh phải có chiều cao tối thiểu `44px`.
3. **Bàn phím di động thông minh**:
   - Ô `Phone`: dùng `type="tel"` / `inputmode="tel"`.
   - Ô `Quantity`: dùng `inputmode="numeric"`.
   - Ô `Date` và `Time`: dùng native mobile picker (`type="date"`, `type="time"`).
4. **Tìm kiếm tên bánh không bị bàn phím che**: Chạm vào ô `Product` mở khung **Mobile Search Picker** rộng rãi ở nửa trên màn hình, lọc gần đúng theo thời gian thực khi gõ.

---

## 3. Luật Dữ liệu & Excel Database (Data & Schema Rules)
1. **Mã đơn hàng (`Order_No`) là khóa gốc (Primary Key)**:
   - Mỗi đơn hàng được cấp một mã số tuần tự tăng dần theo định dạng `ORD-0001`, `ORD-0002`, `ORD-0003`...
   - `Order_No` là khóa duy nhất dùng để truy xuất ngược mọi thông tin đơn hàng và liên kết giữa các sheet.
   - Khi import file Excel cũ, hệ thống tự quét `Order_No` lớn nhất và cấp số kế tiếp (`max + 1`), tuyệt đối không trùng mã.
2. **Cấu trúc file `orders_database.xlsx` gồm 2 Sheet chuẩn hóa**:
   - **Sheet 1: `Orders`** *(1 dòng = 1 đơn hàng)*
     - `Order_No` | `Delivery_Date` (`YYYY-MM-DD`) | `Delivery_Time` (`HH:MM` 24h) | `Customer_Name` | `Phone` (dạng text giữ số `0` đầu) | `Taken_By` | `Notes` | `Total_Qty` (số nguyên) | `Created_At`
   - **Sheet 2: `Order_Items`** *(1 dòng = 1 món bánh trong đơn)*
     - `Order_No` (FK) | `Line_No` | `Quantity` | `Product_Name` | `Category`
3. **Lưu trữ, Đồng bộ & In ấn trên Tab `Excel DB`**:
   - Lưu tức thì vào `localStorage` ngay khi bấm `Save Order` để không bao giờ mất đơn.
   - Đánh dấu trạng thái **Unsaved to Excel** sau mỗi thay đổi để nhắc nhân viên bấm **Export / Share `.xlsx`**.
   - Hỗ trợ **Print Daily Sheet** ngay trong trang `Excel DB`: cho phép **chọn ngày** và chọn định dạng in (**Staff View** theo khung giờ hoặc **Baker View** tổng hợp số lượng bánh trước/sau 11:00 AM) với bố cục chuẩn in A4 rõ ràng.

---

## 4. Luật Nghiệp vụ Nhập đơn & Xem đơn (Business Logic Rules)
### Tab 1: `New Order`
- **Thông tin bắt buộc**: `Customer Name`, `Phone`, `Delivery Date`, `Delivery Time`, `Order Taken By`, và tối thiểu **1 dòng bánh** có `Quantity >= 1` và `Product Name` không rỗng.
- **Số dòng bánh mặc định**: Hiển thị sẵn **4 dòng** trống khi mở form hoặc sau khi reset.
- **Thêm / xóa dòng**: Có nút **`+ Add Item`** để thêm dòng không giới hạn và nút xóa từng dòng (luôn giữ tối thiểu 1 dòng).
- **Danh mục bánh (`products.js`)**: Khởi tạo từ danh sách sản phẩm chính thức trên `https://www.brumbys.com.au/products` (104 sản phẩm thuộc 9 danh mục), hỗ trợ **gợi ý sản phẩm tự động (autocomplete)** ngay khi nhân viên gõ tên bánh để chọn nhanh, đồng thời cho phép nhập tên tùy chỉnh nếu cần.

### Tab 3: `Products` (Quản lý danh sách sản phẩm)
- Cho phép nhân viên/quản lý **tìm kiếm nhanh (Search)** tên sản phẩm để rà soát, thêm hoặc xóa nhanh hơn.
- Cho phép **thêm sản phẩm mới** (`Product Name` + `Category`) vào danh mục của app.
- Cho phép **xóa sản phẩm cũ** không còn bán khỏi danh mục.
- Mọi thay đổi thêm/xóa sản phẩm sẽ lập tức cập nhật vào danh sách gợi ý ở Tab `New Order` và được lưu giữ lâu dài (kèm sheet `Products` trong file `orders_database.xlsx`).

### Tab 2: `View Orders`
- **Lọc & Sắp xếp mặc định**: Chọn ngày cần xem (mặc định `Today`), tự động sắp xếp tất cả các đơn theo `Delivery_Time` tăng dần.
- **Staff Mode**:
  - Hiển thị danh sách đơn theo ngày, **nhóm theo từng khung giờ** (`07:00 – 07:59`, `08:00 – 08:59`, ...).
  - Mỗi đơn hiển thị đầy đủ `Order_No`, giờ giao, tên khách, SĐT (hỗ trợ chạm gọi `tel:`), người nhận đơn, danh sách bánh + số lượng và ghi chú.
- **Baker Mode**:
  - Tổng hợp **tổng số lượng của từng loại bánh** theo ngày đã chọn.
  - Chia bắt buộc thành **2 mốc thời gian**:
    - **Before 11:00 AM**: tất cả các đơn có `Delivery_Time < 11:00`.
    - **After 11:00 AM**: tất cả các đơn có `Delivery_Time >= 11:00`.
  - Cho phép chạm vào từng loại bánh để đối chiếu nhanh các `Order_No` tạo nên tổng số lượng đó.
