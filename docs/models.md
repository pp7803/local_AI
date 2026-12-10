# Model và cấu hình Local AI

## Model đang dùng

Launcher ưu tiên `models/qwen2.5-1.5b-instruct-q4_k_m.gguf` nếu file tồn tại, ngược lại nạp `models/qwen2.5-0.5b.gguf` (rollback: xóa/đổi tên file 1.5B hoặc đặt `LLAMA_MODEL_PATH`).

| File | Nguồn | Kích thước | SHA-256 | Giấy phép |
| --- | --- | --- | --- | --- |
| `qwen2.5-1.5b-instruct-q4_k_m.gguf` | ModelScope `Qwen/Qwen2.5-1.5B-Instruct-GGUF` (repo chính thức của Qwen) | 1117320736 byte | `6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e` | Apache 2.0 (`models/Qwen2.5-LICENSE.txt`) |

Có thể chọn một GGUF khác qua `LLAMA_MODEL_PATH`; không cần sửa launcher. File phải tồn tại và tương thích với bản `llama-server` trong `llama-bin`.

Không có benchmark hiệu năng hoặc đánh giá chất lượng được xác minh trong tài liệu này. Tốc độ, mức dùng RAM và chất lượng trả lời phụ thuộc model/quantization, phần cứng, context và cấu hình llama.cpp; hãy đo trên máy và tác vụ thực tế trước khi so sánh.

## Biến môi trường

Đặt biến trong cùng cửa sổ/phiên môi trường trước khi chạy `run.bat`:

| Biến | Mặc định | Kiểm tra |
| --- | --- | --- |
| `LLAMA_MODEL_PATH` | 1.5B nếu có, ngược lại `models\qwen2.5-0.5b.gguf` | File phải tồn tại; có thể dùng đường dẫn tuyệt đối. |
| `LLAMA_CONTEXT_SIZE` | `4096` | Số nguyên 512–131072; sai định dạng hoặc ngoài khoảng sẽ fallback về 4096. |
| `LLAMA_THREADS` | CPU logic, tối đa 14 | Số nguyên từ 1 đến số CPU logic; giá trị không hợp lệ sẽ dùng mặc định. |

Context cũng được truyền vào backend Next.js qua `LLAMA_CONTEXT_SIZE`. URL backend được launcher đặt thành `LLAMA_BASE_URL=http://127.0.0.1:3002`; MCP backend mặc định là `MCP_BASE_URL=http://127.0.0.1:3011` (có thể đổi bằng `MCP_PORT`). MCP không tự khởi động khi chỉ chạy AI hoặc UI.

Ví dụ trong Command Prompt:

```cmd
set "LLAMA_MODEL_PATH=D:\models\my-model.gguf"
set "LLAMA_CONTEXT_SIZE=4096"
set "LLAMA_THREADS=8"
run.bat
```

## Mạng và MCP

AI và Web UI mặc định chỉ bind `127.0.0.1`. `lan.bat` chỉ mở gateway Web UI ra LAN; AI và MCP vẫn bind loopback. MCP legacy chỉ chạy bằng lệnh `run.bat mcp`; hiện nó bind `0.0.0.0` và chưa có xác thực, vì vậy không mở port hoặc firewall cho dịch vụ này. AI/UI có thể khởi động và chat mà không tự chạy MCP.
