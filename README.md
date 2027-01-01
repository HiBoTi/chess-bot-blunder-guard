# Chess Bot Blunder Guard

Tiện ích Chrome/Edge dành cho chế độ **đấu với máy** trên Chess.com. Stockfish chạy trên máy của bạn để ước lượng mức mất điểm của nước định đi và chặn nếu vượt ngưỡng.

## Cài đặt

Thư mục `dist` đã được tạo sẵn. Trong Chrome mở `chrome://extensions`, hoặc trong Edge mở `edge://extensions`:

1. Bật **Developer mode** / **Chế độ dành cho nhà phát triển**.
2. Chọn **Load unpacked** / **Tải tiện ích đã giải nén**, rồi chọn thư mục `dist` trong dự án.
3. Mở [Chess.com Play Bots](https://www.chess.com/play/computer) và bắt đầu một ván mới. Bảng **Blunder Guard** xuất hiện ở góc dưới bên phải khi nhận diện được bàn.

Để tạo lại tiện ích sau khi sửa mã nguồn, chạy `npm install` rồi `npm run build` trong thư mục dự án và bấm **Reload** ở trang tiện ích.

## Sử dụng

- Bấm quân rồi bấm ô đích hoặc kéo thả quân.
- Khi một nước chưa được phân tích, tiện ích chặn tạm. Hãy thử lại nước đó sau khi engine trả kết quả.
- Ngưỡng mặc định là 2,0 điểm tốt (200 centipawn). Có thể đổi ngưỡng hoặc tắt tiện ích trong bảng.
- Điểm là ước lượng theo tìm kiếm giới hạn, có thể dao động và không bảo đảm phát hiện mọi blunder. Với phong cấp, tiện ích chỉ cho đi nếu mọi lựa chọn phong cấp đều qua ngưỡng.
- Nếu tải lại trang giữa ván và không khôi phục được lịch sử, hãy bắt đầu ván đấu máy mới. Nút **Thử lại** dùng để khởi động lại phân tích khi gặp lỗi.

Tiện ích nhận đường dẫn đấu máy `/play/computer/<bot>` và `/game/computer/<id>`. Chess.com có thể thay đổi giao diện hoặc đường dẫn. Không dùng công cụ phân tích trong ván đấu với người khác theo [quy định Fair Play](https://www.chess.com/legal/fair-play).

## Thành phần

Stockfish.js 17.1 được đóng gói theo GPLv3; bản sao giấy phép và danh sách tác giả nằm trong `dist`. Mã nguồn tương ứng của engine có tại [Stockfish.js](https://github.com/nmrugg/stockfish.js); gói nguồn dùng để dựng được khóa trong `package-lock.json`. Chess.js dùng giấy phép BSD-2-Clause, kèm trong `dist`.
