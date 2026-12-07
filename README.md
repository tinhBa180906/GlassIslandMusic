<div align="center">

<!-- Thay thế đường dẫn ảnh bên dưới bằng logo hoặc banner thực tế của bạn -->
<img src="src-tauri/icons/128x128.png" alt="GlassIsland Music Logo" width="96" height="96" />

# GlassIsland Music

**Trình phát nhạc & Trung tâm tiện ích phong cách Dynamic Island / Tai thỏ thông minh dành cho Windows 10/11**

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%7C%2011-0078D6?style=flat-square&logo=windows)](https://github.com/tinhBa180906/GlassIslandMusic)
[![Tauri](https://img.shields.io/badge/Tauri-v2-FFC131?style=flat-square&logo=tauri&logoColor=black)](https://v2.tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-2021-DEA584?style=flat-square&logo=rust&logoColor=black)](https://www.rust-lang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/License-MIT-22C55E?style=flat-square)](#giấy-phép)

[Tính năng nổi bật](#-tính-năng-nổi-bật) •
[Giao diện minh họa](#-giao-diện-minh-họa) •
[Công nghệ sử dụng](#-công-nghệ-sử-dụng) •
[Cài đặt & Khởi chạy](#-cài-đặt--khởi-chạy) •
[Phím tắt & Thao tác](#-phím-tắt--thao-tác-nhanh)

</div>

---

## Giới thiệu

**GlassIsland Music** biến khu vực cạnh trên màn hình Windows thành một **tai thỏ thông minh (Docked Notch)** hoặc **viên thuốc nổi (Floating Pill)** đa năng. Được xây dựng trên nền tảng **Tauri v2 + Rust + React 19**, ứng dụng kết hợp trình phát nhạc trực tuyến (YouTube Music, SoundCloud) với hiệu ứng kính lỏng **WebGL2 Liquid Glass**, linh vật tương tác theo con trỏ chuột toàn màn hình và bộ công cụ năng suất làm việc tức thì — tất cả vận hành cục bộ, gọn nhẹ và không làm cản trở thao tác trên các cửa sổ đang mở.

---

## Giao diện minh họa

> 💡 *Gợi ý: Bạn có thể chụp ảnh màn hình hoặc quay GIF các chế độ hoạt động và lưu vào thư mục `docs/screenshots/` để hiển thị trực quan trên GitHub.*

| Chế độ Tai thỏ & Trình phát nhạc | Linh vật Pet theo dõi chuột | Bộ công cụ & Cài đặt Studio |
| :---: | :---: | :---: |
| ![Docked Notch Player](docs/screenshots/notch-player.png) | ![Notch Pet](docs/screenshots/notch-pet.png) | ![Studio Settings](docs/screenshots/settings-studio.png) |

---

## Tính năng nổi bật

### 1. Trình phát nhạc trực tuyến & Hiệu ứng thị giác
* **Hỗ trợ đa nguồn phát:** Phát nhạc mượt mà từ **YouTube Music** (hỗ trợ đăng nhập đồng bộ thư viện, danh sách phát, nhấn Thích bài hát thực tế) và **SoundCloud**.
* **Đĩa Vinyl xoay & Bảng màu động:** Đĩa than xoay theo trạng thái phát, thanh tiến trình 60fps và tự động trích xuất bảng màu chủ đạo từ ảnh bìa bài hát để nhuộm ánh sáng cho toàn bộ giao diện.
* **Lời bài hát đồng bộ (Synced Lyrics):** Bố cục 2 cột trực quan khi mở rộng và tự động trượt ngang mượt mà (**Smart Lyric Marquee**) ở thanh thu gọn đối với các câu lời dài.
* **Liquid Glass (WebGL2) & Eco Glass:** Shader khúc xạ kính thời gian thực kèm chế độ Eco Glass tiết kiệm GPU, dải sóng chất lỏng dưới cạnh đáy dao động theo nhịp nhạc (FFT) và hút nhẹ theo con trỏ chuột.
* **Giao diện Sáng / Tối:** Chuyển đổi tức thì giữa **Obsidian Dark** và kính sữa **Frosted Light**.

### 2. Tai thỏ thông minh (Docked Notch) & Cơ chế tránh cản trở
* **Mặc định Docked Notch (`y = 0px`):** Ôm sát cạnh trên màn hình với đường cắt SVG liền khối ở hai góc bo lõm; có thể chuyển sang **Floating Pill** nổi tự do bất cứ lúc nào.
* **Smart Auto-Tuck:** Tự động rụt thành dải chỉ báo siêu mảnh `132×10px` khi bạn phóng to (Maximize) trình duyệt, IDE hoặc ứng dụng khác để không che khuất thanh tab.
* **Hover Intent (`240ms`):** Chống bung nhầm khi quét chuột ngang qua cạnh trên để chuyển tab; chỉ mở rộng khi dừng chuột có chủ đích hoặc bấm trực tiếp.
* **Ghost Click-Through:** Giữ phím `Alt` hoặc kéo cửa sổ từ bên ngoài vào để làm mờ thanh notch (`14%`) và bấm xuyên chuột thẳng xuống các nút/tab nằm bên dưới.

### 3. Linh vật tương tác (Notch Pet)
* Khi tạm dừng nhạc ở chế độ thu gọn, thanh notch chuyển thành khuôn mặt **Pet tối giản** mang sắc màu của bài hát hiện tại.
* Đôi mắt **liếc nhìn theo con trỏ chuột trên toàn màn hình Windows** (qua Win32 `GetCursorPos`), chớp mắt tự nhiên, vẫy tay chào, ửng má hồng khi đưa chuột lại gần và chuyển sang trạng thái ngủ (`zZ`) khi máy nghỉ lâu.

### 4. Bộ công cụ năng suất & Hệ thống tích hợp
* **Quick App Launcher (`Alt + Space`):** Quét ứng dụng từ Start Menu hoặc ghim file `.exe` / `.lnk` yêu thích kèm icon gốc của Windows để tìm và mở nhanh.
* **Lịch sử Clipboard:** Tự động lưu văn bản đã sao chép vào SQLite, hỗ trợ ghim, tìm kiếm và sao chép lại 1 chạm.
* **Công cụ Văn bản (Text Tools):** Chuyển đổi kiểu chữ (`UPPER`, `lower`, `Title Case`, `camelCase`, `snake_case`), định dạng/thu gọn JSON, mã hóa/giải mã Base64 (hỗ trợ tiếng Việt UTF-8), URL và lọc trùng dòng.
* **Ghi chú, Nhắc nhở & Công việc:** Ghi chú Markdown tự động lưu vào SQLite, nhắc nhở hẹn giờ có chuông báo, danh sách Todo, Lịch tháng, Đồng hồ đếm ngược & Bấm giờ.
* **Thời tiết trực tiếp:** Cập nhật nhiệt độ ngay trên thanh thu gọn cùng dự báo theo giờ và 7 ngày qua Open-Meteo (không cần API key).
* **Chụp màn hình & Ống hút màu (Eyedropper):** Chụp toàn màn hình, trễ 3 giây hoặc cửa sổ đang mở (tự lưu PNG và chép sẵn vào Clipboard để `Ctrl + V`), kèm công cụ lấy mã màu `#RRGGBB` tại bất kỳ điểm nào trên màn hình.
* **Kệ kéo-thả tệp (File Shelf):** Kéo thả tệp từ Explorer lên thanh notch để giữ tạm và sao chép dạng tệp gốc (`Ctrl + V` dán trực tiếp vào Zalo, Messenger, Discord, Email, thư mục...).
* **Trung tâm điều khiển (Control Center):** Điều chỉnh âm lượng hệ thống Windows, tắt tiếng, Khóa máy, Tắt màn hình / Ngủ (có xác nhận 2 bước chống bấm nhầm) và mở nhanh cài đặt Wi-Fi, Bluetooth, Âm thanh, Màn hình.

---

## Công nghệ sử dụng

| Lớp kiến trúc | Công nghệ / Thư viện |
| :--- | :--- |
| **Desktop Runtime** | [Tauri v2](https://v2.tauri.app/) (kiến trúc đa cửa sổ nhẹ, tối ưu RAM) |
| **Frontend UI** | [React 19](https://react.dev/), [TypeScript](https://www.typescriptlang.org/), [Tailwind CSS](https://tailwindcss.com/), [Vite 6](https://vite.dev/) |
| **Đồ họa & Motion** | **WebGL2 GLSL Shaders**, SVG `clip-path` & `requestAnimationFrame` |
| **Backend & Hệ thống** | [Rust](https://www.rust-lang.org/), **Win32 API** (`user32`, `gdi32`, `dwmapi`, `shell32`, `comdlg32`), **WASAPI COM** |
| **Lưu trữ & Bảo mật** | **SQLite** (`rusqlite` + `refinery` migrations), **Windows DPAPI** |
| **Dữ liệu thời tiết** | [Open-Meteo API](https://open-meteo.com/) (bộ nhớ đệm TTL 15 phút) |

---

## Cài đặt & Khởi chạy

### Dành cho người dùng cuối (Bộ cài `.exe`)
1. Truy cập trang **[Releases](https://github.com/tinhBa180906/GlassIslandMusic/releases)** và tải file `GlassIsland Music_1.0.0_x64-setup.exe`.
2. Mở file cài đặt. Nếu Windows Defender SmartScreen hiển thị thông báo do ứng dụng chưa ký chứng chỉ thương mại, chọn **More info** → **Run anyway**.
3. Sau khi hoàn tất, ứng dụng sẽ tự động neo gọn ở cạnh trên màn hình và hiển thị biểu tượng điều khiển nhanh dưới khay hệ thống (System Tray).

### Dành cho lập trình viên (Build từ mã nguồn)

**Yêu cầu hệ thống:**
* Hệ điều hành **Windows 10 / 11** (64-bit)
* [Node.js](https://nodejs.org/) v18 trở lên
* [Rust Toolchain](https://www.rust-lang.org/tools/install) (`rustc` & `cargo`)
* [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) (*Desktop development with C++*)

**Các bước thực hiện:**
```powershell
# 1. Clone repository
git clone [https://github.com/tinhBa180906/GlassIslandMusic.git](https://github.com/tinhBa180906/GlassIslandMusic.git)
cd GlassIslandMusic

# 2. Cài đặt các gói phụ thuộc frontend
npm install

# 3. Chạy ứng dụng ở chế độ phát triển (Development)
npm run tauri dev

# 4. Đóng gói bộ cài phát hành (.exe / .msi)
npx tauri build
```
> File cài đặt sau khi build sẽ nằm tại `src-tauri/target/release/bundle/nsis/` và `src-tauri/target/release/bundle/msi/`.

---

## Phím tắt & Thao tác nhanh

| Thao tác / Phím tắt | Chức năng |
| :--- | :--- |
| **Dừng chuột (`240ms`) hoặc Click vào tai thỏ** | Mở rộng trình phát nhạc; bấm lần nữa hoặc chọn tab để mở bảng tiện ích |
| **`Alt + Space`** | Mở nhanh **Quick App Launcher** từ bất kỳ ứng dụng nào |
| **Chạm chuột vào dải mỏng `132×10px` ở mép trên** | Hiển thị tai thỏ khi đang tự rụt gọn trên cửa sổ phóng to |
| **Giữ phím `Alt` (hoặc kéo cửa sổ từ ngoài vào)** | Kích hoạt **Ghost Click-Through** để bấm xuyên chuột xuống bên dưới |
| **Kéo & thả tệp từ Explorer lên notch** | Ghim tệp vào **File Shelf** để sao chép và dán nhanh sang ứng dụng khác |
| **Nhấn `Esc` hoặc click ra vùng ngoài** | Thu gọn nhanh bảng tiện ích về chế độ nghỉ |
| **Biểu tượng Bánh răng (`⚙️`)** | Mở cửa sổ **Settings** để tùy chỉnh *Docked Notch / Floating Pill*, *Liquid / Eco Glass*, *Sáng / Tối*, *Pet*, *Sóng đáy* và phím tắt toàn cục |

---

## Cấu trúc thư mục

```text
GlassIslandMusic/
├── src/                        # Frontend React 19 + TypeScript
│   ├── app/                    # Entry & cửa sổ Island / Settings
│   ├── components/
│   │   ├── glass/              # WebGL2 Liquid Glass, Eco Glass & LiquidWaveEdge
│   │   ├── island/             # Compact, Expanded, Extended, IdlePetFace & Marquee
│   │   ├── panels/             # Apps, Lyrics, Queue, Todo, Calendar, Weather, Capture, Shelf...
│   │   └── settings/           # Giao diện cài đặt Obsidian Studio
│   ├── hooks/                  # Win32 telemetry, idle/cursor tracking & live lyrics
│   ├── ipc/                    # Giao tiếp lệnh Tauri invoke
│   ├── store/                  # Quản lý trạng thái ứng dụng
│   └── utils/                  # Logic thuần & bộ unit test (node --test)
└── src-tauri/                  # Backend Rust + Tauri v2
    ├── migrations/             # SQLite schema migrations (Refinery)
    └── src/
        ├── commands/           # Tauri command handlers
        ├── platform/windows/   # Win32 frameless subclass, hit-test, capture, shelf, WASAPI
        └── storage/            # SQLite repositories & mã hóa DPAPI
```

---

## Quyền riêng tư & An toàn

* **Lưu trữ cục bộ:** Toàn bộ ghi chú, lịch sử clipboard, danh sách công việc và cấu hình được lưu trực tiếp trong cơ sở dữ liệu SQLite trên máy của bạn; ứng dụng không gửi dữ liệu cá nhân lên máy chủ bên thứ ba.
* **Bảo vệ phiên đăng nhập:** Phiên đăng nhập YouTube Music được mã hóa bằng **Windows DPAPI** gắn liền với tài khoản Windows hiện tại.
* **Chạy trong không gian người dùng:** Không yêu cầu quyền Quản trị (Administrator) và không chỉnh sửa tệp hệ thống Windows.

---

## Giấy phép

Dự án được phát hành theo giấy phép **MIT** — xem chi tiết tại tệp [LICENSE](LICENSE) (nếu có).
