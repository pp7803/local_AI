# Local AI

Trợ lý AI chạy hoàn toàn trên máy Windows của bạn. Web UI dùng Next.js, `llama-server` chạy mô hình GGUF cục bộ, và có thể nối thêm các máy chủ [MCP](https://modelcontextprotocol.io) để trợ lý gọi công cụ (ví dụ xuất báo cáo SAP).

```text
Trình duyệt ──► Web UI (Next.js, 3111) ──► llama-server (3002)
                       │
                       └──► các máy chủ MCP do bạn thêm (tùy chọn)
```

## Tính năng

- **Chat tiếng Việt với mô hình cục bộ**, không gửi dữ liệu ra dịch vụ AI bên ngoài.
- **Trả lời câu hỏi hằng ngày**: ngày giờ lấy từ đồng hồ máy, thêm ví dụ few-shot cho các chủ đề phổ biến.
- **Tra cứu tài liệu cục bộ** (tùy chọn): chỉ đọc `README.md` và `docs/*.md`, có trích dẫn nguồn.
- **Kết nối nhiều máy chủ MCP** bằng địa chỉ (URL), xác thực bằng OAuth, key hoặc không xác thực. Mỗi máy chủ có thể kèm *Instruction* và *Context*.
- **Tra cứu web** (tùy chọn) qua SearXNG chạy trong Docker.
- **Bộ đánh giá 80 ca** tiếng Việt trong `eval/` để so sánh các thay đổi prompt hoặc mô hình.

## Yêu cầu

| Thành phần | Ghi chú |
|---|---|
| Windows 10/11 | Các launcher là file `.bat`. |
| Node.js 20.9 trở lên và npm | Chạy Web UI (yêu cầu của Next.js 16). |
| `llama-server` (llama.cpp) | Đặt trong `llama-bin/`. Repo này không chứa binary. |
| Mô hình GGUF | Đặt trong `models/`. Repo này không chứa mô hình. |
| Docker Desktop | Chỉ cần nếu dùng tra cứu web (SearXNG). |

## Cài đặt

1. **Clone repo**

   ```powershell
   git clone https://github.com/pp7803/local_AI.git
   cd local_AI
   ```

2. **Cài thư viện cho Web UI**

   ```powershell
   npm --prefix web-ui ci
   ```

3. **Thêm `llama-server`.** Tải bản build Windows từ [llama.cpp releases](https://github.com/ggml-org/llama.cpp/releases) rồi giải nén vào `llama-bin/` sao cho có file `llama-bin\llama-server.exe`.

4. **Thêm mô hình GGUF** vào `models/`. Mặc định launcher tìm theo thứ tự:

   1. `models\qwen2.5-1.5b-instruct-q4_k_m.gguf`
   2. `models\qwen2.5-0.5b.gguf`

   Mô hình dùng giấy phép Apache 2.0 (xem `models/Qwen2.5-LICENSE.txt`). Có thể dùng mô hình khác bằng `LLAMA_MODEL_PATH`; chi tiết ở [docs/models.md](./docs/models.md).

## Chạy

```powershell
.\run.bat
```

Mở **http://127.0.0.1:3111**. Lần đầu launcher build Web UI nên có thể mất vài phút.

| Lệnh | Tác dụng |
|---|---|
| `run.bat` hoặc `run.bat all` | Chạy AI và Web UI |
| `run.bat ai` | Chỉ chạy `llama-server` tại `127.0.0.1:3002` |
| `run.bat ui` | Build và chạy Web UI tại `127.0.0.1:3111` |
| `run.bat stop` | Hướng dẫn dừng thủ công. Launcher không tự kết thúc tiến trình |

Dừng bằng `Ctrl+C` trong đúng cửa sổ đang chạy. Nếu cổng đã bị chiếm, launcher dừng và báo cổng; hãy kiểm tra tiến trình đang giữ cổng trước khi chạy lại.

## Cổng dịch vụ

| Cổng | Dịch vụ | Nghe trên |
|---:|---|---|
| `3111` | Web UI | `127.0.0.1` |
| `3002` | `llama-server` | `127.0.0.1` |
| `18080` | SearXNG (tùy chọn, Docker) | `127.0.0.1` |

Tất cả chỉ nghe trên loopback, nên chỉ máy đang chạy truy cập được.

## Cấu hình

Đặt biến môi trường trong cùng cửa sổ trước khi chạy `run.bat`:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `LLAMA_MODEL_PATH` | mô hình 1.5B nếu có, không thì 0.5B | Đường dẫn tới file GGUF |
| `LLAMA_CONTEXT_SIZE` | `4096` | Độ dài ngữ cảnh, từ 512 đến 131072 |
| `LLAMA_THREADS` | nhỏ hơn giữa số CPU logic và 14 | Số luồng suy luận |
| `LOCAL_AI_SKIP_SEARCH` | rỗng | Đặt `1` để bỏ qua SearXNG và Docker |
| `SEARXNG_URL` | tự đặt khi SearXNG chạy | Dùng dịch vụ tìm kiếm có sẵn |
| `SEARXNG_HOST_PORT` | `18080` | Đổi cổng SearXNG nếu bị chiếm |

Thiết lập riêng cho Web UI nằm trong `web-ui/.env.local` (xem mẫu `web-ui/.env.example`): `LLAMA_MAX_OUTPUT_TOKENS`, `LOCAL_DOCS_ENABLED`, `LOCAL_AI_MAX_CONCURRENCY`, `LLAMA_MODEL_ID`. Không đặt khóa hay token vào biến `NEXT_PUBLIC_*`.

Ví dụ:

```cmd
set "LLAMA_MODEL_PATH=D:\models\my-model.gguf"
set "LLAMA_THREADS=8"
run.bat
```

## Kết nối máy chủ MCP

Web UI **không tự nối MCP nào**. Mở **Kết nối MCP** (`/mcp`) và thêm từng máy chủ bằng địa chỉ `.../mcp` (tối đa 8). Mỗi máy chủ chọn một cách xác thực:

- **OAuth**: lưu máy chủ rồi bấm **Đăng nhập**. Trình duyệt chuyển sang trang cấp quyền của máy chủ, rồi quay lại `/api/mcp/oauth/callback`.
- **Key**: dán key hoặc Bearer token. Key chỉ lưu phía máy chủ Web UI.
- **Không xác thực**: chỉ dùng cho máy chủ loopback tin cậy.

Mỗi máy chủ có thể có **Instruction** (quy tắc cho trợ lý khi dùng máy chủ đó) và **Context** (thông tin nền như mã kho, thuật ngữ nội bộ). Danh sách lưu ở `.local/mcp-servers.json`, nằm ngoài Git. Chat vẫn chạy bình thường khi chưa nối MCP nào.

Ví dụ nối MCP SAP của dự án [hpdq_sap_mcp](https://github.com/pp7803/hpdq_sap_mcp): thêm `http://127.0.0.1:3020/mcp`, chọn OAuth rồi đăng nhập bằng key cá nhân. 

## Tra cứu web (tùy chọn)

Khi chạy `run.bat` với Docker Desktop ở chế độ Linux containers, launcher khởi động SearXNG và đặt `SEARXNG_URL=http://127.0.0.1:18080`. Không cần API key. Cấu hình nằm trong `scripts/`. Nếu Docker không chạy được, launcher tiếp tục ở chế độ offline; đặt `LOCAL_AI_SKIP_SEARCH=1` để bỏ qua hẳn bước này.

Từ khóa tra cứu được gửi tới nguồn tìm kiếm trên Internet. Lịch sử chat và dữ liệu máy không được gửi đi.

## Kiểm thử

```powershell
npm --prefix web-ui test          # vitest
node eval/check-dataset.mjs       # kiểm tra bộ 80 ca đánh giá
```

Chạy bộ đánh giá cần Web UI và `llama-server` đang chạy; xem [eval/README.md](./eval/README.md). Kết quả chạy được lưu cục bộ trong `eval/reports/` và không đưa lên Git.

## Cấu trúc thư mục

| Thư mục | Nội dung |
|---|---|
| `web-ui/` | Ứng dụng Next.js: giao diện, API chat, kết nối MCP, tra cứu tài liệu |
| `docs/` | Tài liệu về mô hình, chế độ chat, MCP và vận hành |
| `eval/` | Bộ 80 ca đánh giá tiếng Việt, rubric và trình chạy |
| `training/` | Dữ liệu và script tinh chỉnh LoRA (chưa chạy) |
| `scripts/` | Cấu hình SearXNG và công cụ phụ trợ |
| `.claude/skills/` | Bộ skill thiết kế giao diện dùng khi phát triển |
| `models/`, `llama-bin/` | Mô hình và binary `llama-server`, **không nằm trong Git** |
| `.local/` | Token và trạng thái chạy trên máy, **không nằm trong Git** |

## Không có trong repo này

Các phần sau chạy theo máy nên được bỏ qua trong `.gitignore`:

- `models/*.gguf` và `llama-bin/`: file nặng, tải riêng như hướng dẫn trên.
- `.local/`, `.env*`: token, khóa và trạng thái.
- `mcp-system-monitor/`: máy chủ MCP giám sát máy. Khi thư mục này vắng mặt, `run.bat` bỏ qua bước khởi động MCP và Web UI vẫn chạy. Trang **Bảng theo dõi** cần máy chủ này nên sẽ báo chưa kết nối.
- `lan.bat` và các script gateway LAN: chỉ dùng thử nghiệm trên mạng tin cậy.
- `sep.txt`, `sep-clean.xlsx`: dữ liệu cá nhân của người thật.

## Tài liệu

- [docs/models.md](./docs/models.md): mô hình mặc định và cấu hình suy luận.
- [docs/local-ai.md](./docs/local-ai.md): các chế độ chat và tra cứu tài liệu.
- [docs/mcp.md](./docs/mcp.md): kết nối MCP, công cụ và ví dụ. Mô tả máy chủ giám sát máy (`mcp-system-monitor`), thành phần không nằm trong repo này.
- [docs/mcp-implementation.md](./docs/mcp-implementation.md): trạng thái triển khai và các điểm còn mở.
- [docs/note.md](./docs/note.md): sổ tay vận hành và xử lý trùng cổng.
- [training/README.md](./training/README.md): few-shot và tinh chỉnh LoRA.
- [NEW_FEATURE.md](./NEW_FEATURE.md): kế hoạch tính năng MCP chẩn đoán cục bộ.

## Giấy phép

Chưa khai báo giấy phép cho mã nguồn của repo này. Mô hình Qwen2.5 dùng giấy phép Apache 2.0 (`models/Qwen2.5-LICENSE.txt`). Các skill trong `.claude/skills/` giữ giấy phép riêng của từng skill.
