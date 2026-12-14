# Nhà cung cấp AI: Ollama + Qwen 0.5B và API bên ngoài

TestAI không gắn cứng mô hình nào và không tự chạy mô hình. Bạn thêm **nhà cung cấp** trong trang **Mô hình** (`/models`). Mỗi nhà cung cấp là **một OpenAI-compatible endpoint** (`POST {endpoint}/chat/completions`) kèm key (nếu cần) và **danh sách model** bạn muốn dùng. Có thể thêm nhiều nhà cung cấp; model dùng cho từng câu hỏi được chọn ngay ở **khung chat**.

Chỉ nhận một kiểu duy nhất: OpenAI-compatible endpoint. Ollama, LM Studio, vLLM, llama-server, OpenAI, OpenRouter, Groq… đều có endpoint kiểu này.

| Dịch vụ | Endpoint | Cần key |
|---|---|---|
| Ollama (máy này) | `http://127.0.0.1:11434/v1` | Không |
| OpenAI | `https://api.openai.com/v1` | Có |
| OpenRouter | `https://openrouter.ai/api/v1` | Có |
| Groq | `https://api.groq.com/openai/v1` | Có |
| LM Studio | `http://127.0.0.1:1234/v1` | Không |
| llama-server (llama.cpp) | `http://127.0.0.1:8080/v1` | Không |
| Gateway của bạn | ví dụ `http://localhost:20128/v1` | Tùy |

## Cài Ollama và Qwen 0.5B trên Windows

Cần Internet và dung lượng trống để cài Ollama và tải mô hình. Sau khi tải xong, có thể chat offline bằng CPU, không cần GPU.

### Cách nhanh: một lệnh

Mở PowerShell ở thư mục gốc TestAI (nơi có `run.bat`):

```powershell
.\run.bat ollama
# hoặc trực tiếp:
powershell -ExecutionPolicy Bypass -File scripts\setup-ollama.ps1
```

Script sẽ:

1. Tìm `ollama.exe`; nếu chưa có thì cài bằng `winget install -e --id Ollama.Ollama --source winget` (có thể hiện hộp thoại UAC).
2. Kiểm tra Ollama trả lời tại `http://127.0.0.1:11434`; nếu chưa thì chạy `ollama serve` nền.
3. Tải `qwen2.5:0.5b` (~400 MB) nếu chưa có.
4. Gửi một câu chat thử qua `/v1/chat/completions` đúng cách Web UI sẽ gọi.

Tùy chọn: `-Model qwen2.5:1.5b`, `-OllamaUrl http://192.168.1.20:11434`, `-SkipChatTest`. Script không đụng tới tường lửa, không kết thúc tiến trình nào.

### Cách thủ công

```powershell
winget install -e --id Ollama.Ollama --source winget  # hoặc tải bộ cài ở https://ollama.com/download
# mở PowerShell mới để nhận lệnh ollama
ollama pull qwen2.5:0.5b
ollama list                               # phải thấy qwen2.5:0.5b
```

Nếu WinGet báo `Failed when searching source: msstore` hoặc `0x8a15005e` từ nguồn Microsoft Store, dùng lệnh có `--source winget` ở trên. Nếu nguồn `winget` cũng báo lỗi chứng chỉ, dùng bộ cài chính thức tại [ollama.com/download](https://ollama.com/download) hoặc nhờ IT kiểm tra mạng; không tắt xác minh chứng chỉ.

Ollama thường tự chạy nền sau khi cài. Nếu không, chạy `ollama serve` trong một cửa sổ riêng. Kiểm tra nhanh (không qua Web UI):

```powershell
Invoke-RestMethod http://127.0.0.1:11434/v1/models
```

Thử chat trực tiếp bằng `ollama run qwen2.5:0.5b`; gõ `/bye` để thoát. Nếu API đã trả JSON, không cần chạy thêm `ollama serve`. Qwen 0.5B phù hợp để thử chat offline; khi dùng MCP, chọn mô hình hỗ trợ *function calling*.

## Thêm nhà cung cấp trong Web UI

1. Chạy `run.bat` và mở **http://127.0.0.1:3100/models** (hoặc bấm **Mô hình** ở thanh bên).
2. Bấm **Thêm nhà cung cấp**. Có thể bấm nút điền nhanh (**Ollama (máy này)**, **OpenAI**, **OpenRouter**, **Groq**, **LM Studio**) hoặc tự nhập:
   - **Tên**: tên bạn đặt, ví dụ `OpenAI`.
   - **OpenAI-compatible endpoint**: ví dụ `https://api.openai.com/v1`. Dán cả `…/v1/chat/completions` cũng được. Địa chỉ không có đường dẫn (ví dụ `http://127.0.0.1:11434`) tự được thêm `/v1`.
   - **Key API**: tùy chọn; gửi dạng `Authorization: Bearer <key>`.
   - **Model**: gõ tên model đúng như API yêu cầu rồi nhấn Enter, hoặc bấm **Tải danh sách model** để lấy từ `/models` của endpoint rồi bấm từng model muốn thêm. Có thể thêm nhiều model.
3. Bấm **Lưu**. Web UI kiểm tra endpoint trước (đọc `/models`); địa chỉ không kết nối được hoặc key bị từ chối sẽ không được lưu.
4. Quay lại chat và chọn model ở khung nhập (nút có tên model, góc phải dưới ô nhập). Lựa chọn được nhớ trên trình duyệt này; nếu nhà cung cấp hoặc model bị xóa, chat quay về model đầu tiên.

Lưu tối đa 32 nhà cung cấp, mỗi nhà tối đa 100 model.

## Không giới hạn cửa sổ ngữ cảnh

Web UI **không cắt lịch sử và không đặt `max_tokens`**: toàn bộ đoạn chat được gửi cho model ở mỗi lượt, và nhà cung cấp tự quyết định cửa sổ ngữ cảnh cũng như độ dài câu trả lời. Nếu cuộc trò chuyện dài hơn mức model nhận được, endpoint sẽ báo lỗi (Web UI hiển thị gợi ý mở đoạn chat mới). Với model nhỏ như Qwen 0.5B (cửa sổ ngắn), nên mở đoạn chat mới khi đổi chủ đề.

Giới hạn cố định của Web UI chỉ nhằm tránh treo: tối đa 8 yêu cầu chat đồng thời, mỗi yêu cầu tối đa 15 phút, 2 phút chờ chữ đầu tiên và 2 phút im lặng giữa luồng.

## An toàn

- `http://` chỉ cho `localhost`, `127.x`, mạng riêng (`10.x`, `192.168.x`, `172.16–31.x`) và `*.local`. Endpoint ngoài mạng nội bộ **bắt buộc** `https://` để không lộ key.
- Không đưa tên đăng nhập/mật khẩu hay `?query` vào endpoint.
- Key chỉ lưu trên máy chủ Web UI trong `.local/models.json` (không nằm trong Git, quyền 0600) và **không** gửi lại về trình duyệt. Khi sửa nhà cung cấp, để trống ô key để giữ key cũ.
- Với endpoint ngoài máy, nội dung chat được gửi tới nhà cung cấp; trang Mô hình và khung chọn model đánh dấu “Internet” cho các nhà cung cấp này.

## Ollama chạy ở máy khác

Mặc định Ollama chỉ nghe `127.0.0.1`. Để máy khác dùng được, đặt biến môi trường `OLLAMA_HOST=0.0.0.0:11434` trên máy chạy Ollama rồi khởi động lại Ollama, và chỉ làm trong mạng tin cậy (Ollama không có xác thực). Sau đó thêm nhà cung cấp với endpoint `http://<ip-máy-đó>:11434/v1`.

## Nâng cấp từ bản cũ

Tệp `.local/models.json` của bản trước (mỗi mục một model, có `kind` và `contextTokens`) được đọc và chuyển sang định dạng mới tự động: mỗi mục thành một nhà cung cấp có một model; mục kiểu Ollama được thêm `/v1` vào endpoint. Cửa sổ ngữ cảnh cũ không còn dùng.

## Xử lý sự cố

| Triệu chứng | Cách xử lý |
|---|---|
| Banner “Chưa thêm nhà cung cấp” | Vào trang **Mô hình** và thêm một nhà cung cấp. |
| “Không kết nối được endpoint” | Kiểm tra endpoint, mạng và dịch vụ đang chạy. Với Ollama: chạy `ollama serve`, cổng `11434` không bị chiếm. |
| “Endpoint không liệt kê model …” | Chọn tên model có trong **Tải danh sách model**; với Ollama xem `ollama list` và `ollama pull <tên>`. |
| “Endpoint từ chối key” | Dán lại key; với OpenAI/OpenRouter kiểm tra hạn mức. |
| “Cuộc trò chuyện dài hơn mức model này nhận được” | Mở **Đoạn chat mới** hoặc chọn model có cửa sổ ngữ cảnh lớn hơn. |
| Câu trả lời hiện lỗi “Luồng model kết thúc trước tín hiệu hoàn tất” | Đã xử lý: luồng kết thúc ngay sau `finish_reason` (không có `[DONE]`) được coi là hoàn tất. Nếu vẫn gặp, endpoint đã ngắt giữa chừng; thử lại. |
| `ollama` không nhận lệnh sau khi cài | Mở PowerShell mới (PATH chỉ cập nhật cho cửa sổ mới). |
