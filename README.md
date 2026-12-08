<div align="center">

<img src="src-tauri/icons/128x128.png" alt="GlassIsland Music Logo" width="88" height="88" />

# GlassIsland Music

**Tai thỏ thông minh phong cách Dynamic Island cho Windows 10/11**  
*Đồng bộ nhạc toàn hệ thống · Thông báo Windows · Vòng tròn OSD · Bộ công cụ năng suất*

[![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011%20(64--bit)-0078D6?style=flat-square&logo=windows&logoColor=white)](https://github.com/tinhBa180906/GlassIslandMusic/releases/latest)
[![Release](https://img.shields.io/badge/Version-v3.3.2-22C55E?style=flat-square)](https://github.com/tinhBa180906/GlassIslandMusic/releases/latest)
[![Tauri](https://img.shields.io/badge/Tauri-v2-FFC131?style=flat-square&logo=tauri&logoColor=black)](https://v2.tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-Native-DEA584?style=flat-square&logo=rust&logoColor=black)](https://www.rust-lang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)

<br />

[![Tải xuống cho Windows](https://img.shields.io/badge/⬇%20Tải%20bộ%20cài%20Windows%20(.exe)-0078D6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/tinhBa180906/GlassIslandMusic/releases/latest)

<br />

[Tính năng nổi bật](#-tính-năng-nổi-bật) •
[Cài đặt](#-cài-đặt) •
[Thao tác nhanh](#-phím-tắt--thao-tác-nhanh) •
[Công nghệ](#-công-nghệ-cốt-lõi) •
[Chạy từ mã nguồn](#-chạy-từ-mã-nguồn)

</div>

---

## Giới thiệu

**GlassIsland Music** biến mép trên màn hình Windows thành một **tai thỏ kính lỏng (Docked Notch)** hoặc **viên thuốc nổi (Floating Pill)** gọn nhẹ, phản hồi theo mọi tương tác trên laptop của bạn. Ứng dụng hoạt động hoàn toàn cục bộ, tự động đồng bộ bài hát từ mọi nguồn phát trên máy, hiển thị thông báo Windows theo thời gian thực và gom gọn các tiện ích dùng hằng ngày ngay trong tầm chuột mà không cản trở cửa sổ làm việc.

---

## Tính năng nổi bật

### 1. Đồng bộ nhạc toàn hệ thống & Điều khiển trực tiếp
* **Thuần hiển thị & điều khiển từ xa (Windows GSMTC):** Tự động bắt nhạc đang phát từ **Spotify, YouTube Music, YouTube, SoundCloud, Chrome, Edge, VLC...** Đóng tab trình duyệt hoặc thoát app nhạc là tai thỏ tự xóa bài về trạng thái nghỉ ngay lập tức.
* **Tương tác trực tiếp vào nguồn phát:** Hỗ trợ **Play/Pause, Next, Prev, tua `±10s`, kéo thanh tiến trình, Shuffle và Repeat** (tích hợp *Browser Repeat-One Assist* tự lặp bài trên trình duyệt).
* **Đĩa Vinyl động & Lời bài hát đồng bộ:** Đĩa than xoay theo trạng thái phát, tự nhuộm màu giao diện theo ảnh bìa, chạy sóng âm thanh WASAPI theo nhịp nhạc và hiển thị **Synced Lyrics (LRCLIB)** kèm nút tắt/bật lời 1 chạm ngay cạnh bài hát.

### 2. Tai thỏ thông minh & Linh vật tương tác
* **Docked Notch không cản trở:** Ôm sát mép trên màn hình, tự rụt thành dải mảnh `132×10px` (**Smart Auto-Tuck**) khi phóng to cửa sổ và hỗ trợ xuyên chuột (**Ghost Click-Through**) khi giữ `Alt` hoặc kéo cửa sổ.
* **Hiệu ứng kính lỏng & Thanh Dock tự ẩn:** Chuyển đổi giữa **Liquid Glass (WebGL2)** / **Eco Glass** và giao diện **Tối / Sáng**; thanh chuyển tab đặt dưới đáy tự ẩn gọn và trượt xuống mượt khi rê chuột vào.
* **Notch Pet tối giản:** Tự xuất hiện khi nghỉ nhạc với đôi mắt phát sáng liếc theo con trỏ chuột trên toàn màn hình.

### 3. Vòng tròn OSD, Thông báo Windows & Tương tác Laptop
* **Vòng tròn `%` trực quan:** Tự ló tai thỏ hiển thị vòng tròn mượt mà mỗi khi tăng/giảm **Âm lượng** hoặc **Độ sáng màn hình** (kể cả khi đang mở toàn màn hình).
* **Thông báo Windows theo thời gian thực:** Hiển thị mọi thông báo từ **Zalo, Messenger, Discord, Gmail, Outlook, Windows...** ngay trên tai thỏ kèm biểu tượng **Chuông** đếm chưa đọc để xem lại, sao chép hoặc xóa nhanh.
* **Micro-HUD cho mọi thao tác máy:** Tự động hiện biểu tượng riêng khi bật/tắt **Chế độ máy bay**, **Copy (`Ctrl + C`)**, **Caps Lock / Num Lock**, **Cắm/Rút sạc**, **Tiết kiệm pin**, **Kết nối/Mất mạng** và **Đổi tai nghe / thiết bị âm thanh**.

### 4. Bảng thông tin PC & Bộ công cụ năng suất
* **PC Info & Control Center:** Giám sát **CPU, RAM, Pin, ổ đĩa, biểu đồ tốc độ mạng `↓ / ↑`** trực tiếp cùng thanh trượt Âm lượng / Độ sáng và phím tắt Khóa máy, Ngủ, Wi-Fi, Bluetooth.
* **Chụp màn hình, OCR ngoại tuyến & Pick Color:** Chụp ảnh lưu thẳng vào Clipboard, **tách chữ từ ảnh ngoại tuyến** (ảnh chụp, clipboard hoặc file ảnh bằng Windows OCR) và hút mã màu `#HEX` trên toàn màn hình.
* **Tiện ích làm việc tức thì:** **Quick App Launcher (`Alt + Space`)**, lịch sử **Clipboard**, **Kệ kéo-thả tệp (File Shelf)**, **Ghi chú**, **Todo**, **Lịch**, **Đếm ngược / Bấm giờ**, **Thời tiết** và **Công cụ xử lý văn bản** (JSON, Base64, đổi kiểu chữ).
* **Trung tâm Settings toàn diện:** Tùy chỉnh toàn bộ giao diện, bật/tắt từng loại HUD, ẩn/hiện tab trên Dock, phím tắt toàn cục và khởi động cùng Windows.

---

## Cài đặt

1. Tải tệp cài đặt **`GlassIsland Music_x.x.x_x64-setup.exe`** mới nhất tại trang **[Releases](https://github.com/tinhBa180906/GlassIslandMusic/releases/latest)**.
2. Mở tệp `.exe` để cài đặt (hoặc cập nhật đè lên phiên bản cũ).
3. Nếu **Windows Defender SmartScreen** hiển thị cảnh báo do ứng dụng chưa ký chứng chỉ thương mại, chọn **More info** → **Run anyway** để tiếp tục.

> **Lưu ý quyền Thông báo:** Để tai thỏ hiển thị thông báo từ Zalo, Discord, Mail..., mở **Settings (`⚙️`) → Notch & HUD → Windows Notifications** và bấm **Grant Permission** nếu Windows yêu cầu cấp quyền.

---

## Phím tắt & Thao tác nhanh

| Thao tác / Phím tắt | Chức năng |
| :--- | :--- |
| **Dừng chuột (`240ms`) hoặc Click vào tai thỏ** | Mở rộng trình điều khiển nhạc và bảng tiện ích |
| **Rê chuột xuống vạch mảnh dưới đáy** | Mở thanh **Bottom Icon Dock** để chuyển đổi giữa các tab |
| **`Alt + Space`** | Mở nhanh **Quick App Launcher** từ bất kỳ ứng dụng nào |
| **Chạm chuột vào dải mỏng `132×10px` ở mép trên** | Hiện lại tai thỏ khi đang tự rụt gọn trên cửa sổ phóng to |
| **Giữ phím `Alt` (hoặc kéo cửa sổ từ ngoài vào)** | Bật **Ghost Click-Through** để bấm xuyên chuột xuống bên dưới |
| **Kéo & thả tệp lên tai thỏ** | Ghim tệp vào **File Shelf** để dán nhanh (`Ctrl + V`) sang app khác |
| **Bấm biểu tượng Chuông (`🔔`) / Bánh răng (`⚙️`)** | Xem lại danh sách thông báo Windows / Mở cửa sổ Cài đặt |

---

## Công nghệ cốt lõi

* **Runtime & Backend:** Tauri v2, Rust, Win32 API, WASAPI, Windows WinRT (GSMTC, OCR, UserNotificationListener)
* **Frontend & Đồ họa:** React 19, TypeScript, Tailwind CSS, Vite 6, WebGL2 GLSL Shaders
* **Lưu trữ cục bộ:** SQLite (lưu ghi chú, lịch sử clipboard, công việc và cấu hình trực tiếp trên máy — không gửi dữ liệu cá nhân ra bên ngoài)

---

## Chạy từ mã nguồn

Yêu cầu trên Windows 10/11 (64-bit): **Node.js 18+**, **Rust Toolchain** và **Microsoft C++ Build Tools**.

```powershell
git clone [https://github.com/tinhBa180906/GlassIslandMusic.git](https://github.com/tinhBa180906/GlassIslandMusic.git)
cd GlassIslandMusic
npm install

# Chạy chế độ phát triển
npm run tauri dev

# Đóng gói bộ cài phát hành (.exe / .msi)
npx tauri build
```

---

## Giấy phép

Phát hành theo giấy phép **MIT**.
