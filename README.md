# TestAI

Vỏ giao diện chat tiếng Việt (Next.js) và nơi **kết nối MCP**. TestAI **không đi kèm và không chạy** mô hình hay máy chủ MCP nào: bạn tự thêm chúng trong giao diện.

```text
Trình duyệt ──► Web UI (Next.js, cổng 3100) ──► các nhà cung cấp bạn thêm (Ollama hoặc bất kỳ OpenAI-compatible endpoint)
                         │
                         └──► các máy chủ MCP bạn thêm bằng URL (tùy chọn)
```

## Những gì TestAI làm

- **Chat tiếng Việt** với mô hình bạn chọn ở trang **Mô hình** (`/models`): Ollama trên máy bạn, hoặc bất kỳ API tương thích OpenAI (`/v1/chat/completions`).
- **Kết nối MCP** ở trang **Kết nối MCP** (`/mcp`): thêm máy chủ bằng URL, xác thực OAuth / key / không xác thực, kèm *Instruction* và *Context* cho từng máy chủ.
- **Hướng dẫn tự cài Ollama + Qwen 0.5B** ngay trong trang Mô hình và trong [docs/ollama.md](./docs/ollama.md).
- Trả lời ngày giờ theo đồng hồ máy, tra cứu tài liệu dự án (`README.md`, `docs/*.md`), và xuất báo cáo MB51 nếu bạn đã thêm máy chủ MCP SAP.

Những gì **không** có: nginx, `llama-server`, máy chủ MCP tích hợp sẵn, công cụ đọc CPU/RAM, tra cứu web, truy cập LAN.

## Yêu cầu

| Thành phần | Ghi chú |
|---|---|
| Windows 10/11 | Launcher là `run.bat`. |
| Node.js 20.9 trở lên và npm | Chạy Web UI (yêu cầu của Next.js 16). |
| Một nhà cung cấp AI | Ollama (khuyến nghị) hoặc bất kỳ OpenAI-compatible endpoint. |

## Chạy

```powershell
git clone https://github.com/pp7803/local_AI.git
cd local_AI
npm --prefix web-ui ci
.\run.bat
```

Mở **http://127.0.0.1:3100**. Launcher build rồi chạy Next.js, chỉ nghe loopback.

Cổng Web UI lấy từ `UI_PORT` trong `.env` (mặc định `3100`). Đổi bằng cách tạo `.env` từ mẫu:

```powershell
copy .env.example .env
```

`.env` chỉ có đúng một biến `UI_PORT`; biến đã đặt sẵn trong cửa sổ (`set UI_PORT=3200`) được ưu tiên hơn file.

| Lệnh | Tác dụng |
|---|---|
| `run.bat` hoặc `run.bat ui` | Build và chạy Web UI |
| `run.bat ollama` | Cài Ollama + tải Qwen 0.5B + chạy thử chat (tùy chọn) |
| `run.bat stop` | In hướng dẫn dừng. Launcher không tự kết thúc tiến trình |

Dừng bằng `Ctrl+C` trong đúng cửa sổ đang chạy. Nếu cổng bị chiếm, launcher dừng và báo cổng; hãy tự kiểm tra tiến trình đang giữ cổng.

## Thêm nhà cung cấp và model

Chat cần ít nhất một nhà cung cấp. Mở **http://127.0.0.1:3100/models** → **Thêm nhà cung cấp**. Có thể thêm nhiều nhà cung cấp, mỗi nhà nhiều model; model cho từng câu hỏi chọn ngay ở khung chat:

- **Ollama + Qwen 0.5B trên máy này:** chạy `.\run.bat ollama` (cài Ollama bằng `winget`, tải `qwen2.5:0.5b` ~400 MB, chạy thử một câu), rồi chọn **Ollama (máy này)** → **Tải danh sách model** → **Lưu**.
- **API bên ngoài:** nhập OpenAI-compatible endpoint (ví dụ `https://api.openai.com/v1`), key và các model.

Nhà cung cấp, model và key lưu ở `.local/models.json` (ngoài Git); key không bao giờ gửi lại trình duyệt. Không giới hạn cửa sổ ngữ cảnh: toàn bộ đoạn chat được gửi và nhà cung cấp tự quyết định. Hướng dẫn chi tiết, bảng địa chỉ các dịch vụ phổ biến và xử lý sự cố: [docs/ollama.md](./docs/ollama.md).

## Kết nối MCP

Mở **Kết nối MCP** (`/mcp`) và thêm từng máy chủ MCP chuẩn (Streamable HTTP) bằng địa chỉ của nó, ví dụ `http://127.0.0.1:3020/mcp` (tối đa 8). Mỗi máy chủ chọn một cách xác thực:

- **OAuth**: lưu rồi bấm **Đăng nhập**; trình duyệt chuyển sang trang cấp quyền của máy chủ, rồi quay lại `/api/mcp/oauth/callback`.
- **Key**: dán key hoặc Bearer token. Key chỉ lưu phía máy chủ Web UI.
- **Không xác thực**: chỉ dùng cho máy chủ loopback tin cậy.

Mỗi máy chủ có thể có **Instruction** (quy tắc cho trợ lý khi dùng máy chủ đó) và **Context** (thông tin nền như mã kho, thuật ngữ). Danh sách lưu ở `.local/mcp-servers.json`, ngoài Git. Chat chạy bình thường khi chưa nối MCP nào.

Ví dụ nối MCP SAP của dự án [hpdq_sap_mcp](https://github.com/pp7803/hpdq_sap_mcp): thêm `http://127.0.0.1:3020/mcp`, chọn OAuth rồi đăng nhập bằng key cá nhân. Dùng mô hình có hỗ trợ OpenAI-compatible function calling. Chat lấy danh sách tool, mô tả và schema từ các kết nối đang bật; mô hình tự chọn tool, hỏi lại khi thiếu thông tin và có thể gọi trực tiếp khi yêu cầu đã rõ. TestAI không cần quy định từ khóa hoặc mẫu câu riêng cho từng báo cáo.

## Kiểm thử

```powershell
npm --prefix web-ui test
node eval/check-dataset.mjs     # kiểm tra bộ 80 ca đánh giá
```

Chạy bộ đánh giá `eval/run.mjs` cần Web UI đang chạy và một mô hình đã thêm; xem [eval/README.md](./eval/README.md).

## Cấu trúc thư mục

| Thư mục | Nội dung |
|---|---|
| `web-ui/` | Ứng dụng Next.js: giao diện chat, trang Mô hình, trang Kết nối MCP, các API tương ứng |
| `docs/ollama.md` | Cài Ollama + Qwen 0.5B, thêm nhà cung cấp OpenAI-compatible |
| `scripts/setup-ollama.ps1` | Script cài Ollama + tải mô hình (gọi bởi `run.bat ollama`) |
| `eval/` | Bộ 80 ca đánh giá tiếng Việt, rubric và trình chạy |
| `training/` | Dữ liệu và script tinh chỉnh LoRA (chưa chạy; xem ghi chú đầu file) |
| `.claude/skills/` | Bộ skill thiết kế giao diện dùng khi phát triển |
| `.local/` | Mô hình, MCP và token trên máy, **không nằm trong Git** |

## Giấy phép

Chưa khai báo giấy phép cho mã nguồn của repo này. Mô hình bạn chọn có giấy phép riêng (ví dụ Qwen2.5 dùng Apache 2.0). Các skill trong `.claude/skills/` giữ giấy phép riêng của từng skill.
