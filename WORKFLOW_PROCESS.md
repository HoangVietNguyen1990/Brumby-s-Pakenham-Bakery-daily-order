# Workflow & Process — Brumby's Bakery Order Manager

Tài liệu này mô tả **quy trình phát triển ứng dụng**, **luồng thao tác vận hành trên điện thoại**, và **danh sách kiểm thử (QA Checklist)** trước khi bàn giao.

---

## 1. Quy trình phát triển (Development Process)

1. **Giai đoạn 1 — Khảo sát & Thu thập dữ liệu sản phẩm**
   - Truy xuất danh sách sản phẩm chính thức từ `https://www.brumbys.com.au/products?format=json` (104 sản phẩm / 9 danh mục).
   - Chuẩn hóa tên bánh, loại bỏ bản trùng lặp (nếu có), gắn danh mục rõ ràng và xuất thành file `products.js`.
2. **Giai đoạn 2 — Chuẩn hóa Excel Database**
   - Khóa cấu trúc 2 sheet (`Orders` & `Order_Items`) liên kết bằng `Order_No` thông qua file mẫu `orders_database.xlsx`.
   - Đảm bảo đọc/ghi 2 chiều bằng thư viện **SheetJS (`xlsx`)** giữ nguyên định dạng ngày/giờ và số điện thoại.
3. **Giai đoạn 3 — Xây dựng Giao diện Mobile-First (`index.html`, `styles.css`)**
   - Thiết kế Bottom Tab Bar (`New Order` | `View Orders` | `Excel DB`).
   - Áp dụng theme màu chuẩn Brumby's Bakery (`#436026`, `#8A946B`, `#F7F5F0`, `#231F20`, `#C98A1E`).
4. **Giai đoạn 4 — Lập trình Logic ứng dụng (`app.js`)**
   - Quản lý trạng thái đơn hàng, sinh mã `Order_No` tự tăng.
   - Mobile Search Picker tìm kiếm gần đúng (fuzzy + multi-keyword) trên 104 sản phẩm.
   - Bộ lọc ngày, Staff Mode (nhóm theo khung giờ) và Baker Mode (tổng hợp số lượng bánh Before / After 11:00 AM).
   - Xuất / Chia sẻ (`navigator.share` + download fallback) và Nạp lại file `orders_database.xlsx`.
5. **Giai đoạn 5 — Kiểm thử trên kích thước điện thoại**
   - Kiểm thử toàn diện trên viewport di động (`390×844`) theo QA Checklist bên dưới.

---

## 2. Luồng vận hành ứng dụng (Operational Flowcharts)

### Luồng tổng thể
```mermaid
flowchart TD
    Open["Open Mobile App (index.html)"] --> Cache["Load localStorage + 104 Brumby's Products"]
    Cache --> Nav{"Bottom Tab Bar"}
    Nav --> T1["Tab 1: New Order"]
    Nav --> T2["Tab 2: View Orders"]
    Nav --> T3["Tab 3: Excel DB"]
    T1 --> Save["Assign Order_No & Save"]
    Save --> Badge["Show Unsaved Excel Badge"]
    Badge --> T3
    T3 --> Export["Export / Share orders_database.xlsx"]
    T3 --> Import["Import orders_database.xlsx"]
    Import --> Cache
```

### Luồng Tab `View Orders` (Staff Mode vs Baker Mode)
```mermaid
flowchart TD
    Date["Select Date (Today / Tomorrow / Date Picker)"] --> Sort["Filter by Date & Sort by Time ASC"]
    Sort --> Toggle{"Mode Toggle"}
    Toggle -- "Staff Mode" --> Hourly["Group Orders by Hour (07:00-07:59, 08:00-08:59...)"]
    Hourly --> Card["Order Card: Order_No, Time, Customer, Tap-to-Call, Taken By, Items, Notes"]
    Toggle -- "Baker Mode" --> Split["Split by 11:00 AM Cutoff"]
    Split --> AM["Before 11:00 AM (time < 11:00) -> Sum Qty per Product"]
    Split --> PM["After 11:00 AM (time >= 11:00) -> Sum Qty per Product"]
    AM --> Table["Bake Summary Table + Order_No Drilldown"]
    PM --> Table
```

---

## 3. Quy trình kiểm thử trước khi sử dụng (QA Checklist)

- [ ] **Order Entry (`New Order`)**:
  - [ ] Tự động hiển thị đúng mã `Order_No` kế tiếp (`ORD-0001`, `ORD-0002`...).
  - [ ] Hiển thị sẵn 4 dòng bánh mặc định; bấm `+ Add Item` thêm được dòng thứ 5, 6...; bấm `×` xóa được dòng.
  - [ ] Gõ tìm kiếm (VD: `"beef pie"`, `"sourdough"`, `"tiger"`) trả về đúng các bánh Brumby's gần nhất và chạm chọn được ngay.
  - [ ] Chặn lưu và báo lỗi rõ ràng nếu thiếu trường bắt buộc hoặc thiếu số lượng.
- [ ] **Order Dashboard (`View Orders`)**:
  - [ ] Chọn ngày `2026-12-06` hiển thị đủ các đơn, tự sắp xếp đúng thứ tự giờ.
  - [ ] **Staff Mode**: Nhóm đúng các khung giờ (`07:00–07:59`, `08:00–08:59`, `09:00–09:59`, `11:00–11:59`, `14:00–14:59`), bấm vào SĐT mở được trình gọi điện.
  - [ ] **Baker Mode**: Cộng đúng tổng số lượng từng loại bánh, tách chính xác đơn `< 11:00` vào **Before 11:00 AM** và đơn `>= 11:00` vào **After 11:00 AM**.
- [ ] **Excel Database (`Excel DB`)**:
  - [ ] Import được file mẫu `orders_database.xlsx` và hiển thị đủ 6 đơn mẫu, `Order_No` tiếp theo tự động nhảy lên `ORD-0007`.
  - [ ] Thêm 1 đơn mới rồi Export ra `.xlsx`, mở lại bằng Excel thấy đủ cả 2 sheet `Orders` và `Order_Items` khớp `Order_No`.
- [ ] **Mobile Usability**:
  - [ ] Không bị vỡ giao diện hoặc tràn ngang ở màn hình `390×844`.
  - [ ] Chạm vào các ô nhập liệu không bị zoom đột ngột (font `>= 16px`).
