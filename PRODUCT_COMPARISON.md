# So sánh Danh mục Sản phẩm — Brumby's Pakenham (POS vs App)

Đối chiếu từ 2 ảnh bill POS của tiệm (kèm ghi chú viết tay) với 103 sản phẩm ban đầu lấy từ `brumbys.com.au`.

- **Tổng số sản phẩm cũ (`products.js`)**: `103`
- **Số món trùng / đã có sẵn từ 2 ảnh**: `24`
- **Số món MỚI được bổ sung vào cơ sở dữ liệu**: `65`
- **Tổng số sản phẩm sau khi gộp**: **`168`**

---

## 1. Các món đã có sẵn trong cơ sở dữ liệu (24 món)

| Tên trên bill POS | Tên tương ứng đã có trong App | Danh mục |
|---|---|---|
| Slice Vanilla | Vanilla Slice | Sweet |
| Donut Long John | Long John Donut | Sweet |
| Almond Croissant | Almond Croissant | Sweet |
| Apple Turnover | Apple Turnover | Sweet |
| Rum Ball | Rum Balls | Seasonal |
| Lamington | Lamington | Sweet |
| Croissant Plain | The OG Croissant | Sweet |
| Pie Beef | Beef Pie | Hot Products |
| Sausage Roll Party | Party Sausage Roll | Hot Products |
| Butter Chicken Pie | Butter Chicken Pie | Hot Products |
| Pie Beef Cheese & Bacon | Beef, Cheese & Bacon Pie | Hot Products |
| Pie Beef & Mushroom | Beef & Mushroom Pie | Hot Products |
| Pie Beef & Potato | Potato Top Pie | Hot Products |
| Pie Beef Curry | Curry Pie | Savoury |
| Sausage Roll Cheese & Spinach | Spinach & Cheese Roll | Hot Products |
| Christmas Cake | Christmas Cake | Seasonal |
| Christmas Pudding Large | Christmas Pudding | Seasonal |
| Fruit Mince Tart Single | Fruit Mince Tart | Seasonal |
| Traditional Shortbread | Traditional Shortbread | Seasonal |
| Macadamia Shortbread Bite | Macadamia Shortbread Bite | Seasonal |
| Roasted Pecan Caramel Tart | Roasted Pecan Caramel Tart | Seasonal |
| Pipe Loaf White | Pipe Loaf | Bread |
| Tiger Bread | White Tiger Loaf | Vegan |
| Baguette *(viết tay)* | White Baguette | Bread |

---

## 2. Danh sách 65 món MỚI vừa nhập vào cơ sở dữ liệu (`products.js`)

### Drinks — Nước giải khát (16 món mới)
- Coke 390ml
- Coke 600ml
- Coke Zero 390ml
- Coke Zero 600ml
- Sprite Lemon 600ml
- Fanta Raspberry 600ml
- Fanta 600ml
- Energy Drink V 250ml
- Fuze Black Tea Peach 500ml
- Fuze Black Tea Lemon 500ml
- Powerade Berry Ice 600ml
- Powerade Mountain Blast 600ml
- Fruit Box Tropical 250ml
- Mt Franklin Still Water 600ml
- Mt Franklin Sparkling 450ml
- Kirks Creaming Soda 600ml

### Coffee & Hot Drinks — Cà phê & Trà (21 món mới — Small / Medium / Large)
- Caffe Latte Small / Caffe Latte Medium / Caffe Latte Large
- Cappuccino Small / Cappuccino Medium / Cappuccino Large
- Flat White Small / Flat White Medium / Flat White Large
- Hot Chocolate Small / Hot Chocolate Medium / Hot Chocolate Large
- Long Black Small / Long Black Medium / Long Black Large
- Mocha Small / Mocha Medium / Mocha Large
- Tea Black Small / Tea Black Medium / Tea Black Large

### Sweet — Bánh ngọt & Slice (13 món mới)
- Caramel Slice
- Rocky Road Slice
- Hedgehog Slice
- Beesting Bun Mini
- Vanilla Slice Donut
- Cupcake Iced
- Mini Cupcake Iced
- Apple Pie
- Apple Cake *(viết tay)*
- Pistachio Croissant *(viết tay)*
- Shortbread
- Cookies *(viết tay)*
- Custard Tart

### Hot Products — Đồ nóng (6 món mới)
- Party Pie
- Sausage Roll (Standard)
- Slow Cooked Beef & Pepper Pie
- Beef Pastie
- Vegetable Pastie
- Pig in Blanket *(viết tay)*

### Bread & Rolls — Bánh mì ổ & Roll (9 món mới)
- Vienna Mini White *(Bread)*
- Pasta Dura Loaf *(Bread)*
- Sourdough Vienna *(Bread)*
- Tiger Cob *(Bread)*
- Champagne Loaf *(Bread — viết tay)*
- Champagne Vienna *(Bread — viết tay)*
- Italian Vienna *(Bread — viết tay)*
- Italian Roll *(Rolls — viết tay)*
- Vietnamese Rolls *(Rolls — viết tay)*
