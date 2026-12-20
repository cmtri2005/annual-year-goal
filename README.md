# Năm của mình

Lịch cả năm + mục tiêu + vision board + nhật ký. Đăng nhập bằng Google, dữ liệu mỗi người lưu riêng trong Postgres.

## Đưa lên mạng miễn phí (Neon + Google + Render)

1. **Neon** (neon.com) → tạo project, region Singapore → copy *connection string* (`postgresql://...sslmode=require`).
2. **Render** (render.com) → New → Blueprint → chọn repo GitHub này. Tạm điền `DATABASE_URL`, các biến Google điền sau. Ghi lại link app, vd. `https://nam-cua-minh.onrender.com`.
3. **Google Cloud Console** (console.cloud.google.com) → tạo project:
   - *APIs & Services → OAuth consent screen*: loại **External**, điền tên app + email. Ở mục *Test users* thêm Gmail của những người được dùng (hoặc bấm *Publish app*).
   - *Credentials → Create credentials → OAuth client ID* → loại **Web application** → *Authorized redirect URIs*:
     - `https://nam-cua-minh.onrender.com/auth/google/callback`
     - `http://localhost:3000/auth/google/callback` (để chạy trên máy)
   - Copy **Client ID** và **Client secret**.
4. Quay lại Render → *Environment* → điền:
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: ở bước 3
   - `ALLOWED_EMAILS`: các Gmail được phép dùng, cách nhau dấu phẩy, vd. `ban@gmail.com,nguoiay@gmail.com` (để trống = mọi tài khoản Google)
5. Mở link app → *Đăng nhập bằng Google*.

Gói free: Render "ngủ" sau 15 phút không ai dùng, lần mở đầu chờ ~1 phút. Mọi dữ liệu nằm ở Neon nên Render ngủ/deploy lại không mất gì. Bấm **Sao lưu** định kỳ: file tải về chứa cả ảnh, dùng **Khôi phục** để nạp lại.

## Chạy trên máy

```bash
npm ci
neon env pull   # (đã liên kết Neon qua `neon init`) ghi DATABASE_URL vào .env.local
GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... node --env-file=.env.local server.js   # http://localhost:3000
DATABASE_URL=postgres://... node --test   # test, dùng DB thử (sẽ xoá sạch bảng)
```
