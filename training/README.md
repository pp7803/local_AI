# Huấn luyện AI local cho câu hỏi hằng ngày

> **Lưu ý:** TestAI nay chỉ là giao diện + kết nối MCP, không còn đi kèm `llama-server` hay thư mục `models/`. Các đường dẫn `llama-bin\` và `models\` dưới đây là của cách chạy cũ: tự tải `llama.cpp` và mô hình GGUF vào đó nếu bạn vẫn muốn thử LoRA, rồi thêm `llama-server` ở trang **Mô hình** (endpoint `http://127.0.0.1:3102/v1`).

Có hai lớp, dùng chung một nguồn dữ liệu
`web-ui/src/lib/server/daily/daily-qa.json` (60 cặp hỏi đáp, 6 chủ đề):

| Lớp | Trạng thái | Cần gì |
|---|---|---|
| 1. Few-shot lúc chạy (không đổi trọng số) | Đã bật trong `/api/chat` | Không cần gì thêm |
| 2. Fine-tune LoRA | Có script, **chưa chạy** | GPU (Colab T4 là đủ cho 0.5B) |

## Lớp 1 — Few-shot + ngày giờ (đang chạy)

- Mỗi câu hỏi được so khớp với bộ Q&A; tối đa 2 cặp liên quan nhất được chèn vào
  system prompt làm ví dụ. Nếu ví dụ làm mất lịch sử hội thoại thì ví dụ bị bỏ trước.
- Câu hỏi “bây giờ mấy giờ / hôm nay thứ mấy / ngày mai ngày bao nhiêu” được trả
  lời trực tiếp từ đồng hồ máy, không qua model. Đặt múi giờ bằng
  `LOCAL_AI_TIMEZONE=Asia/Ho_Chi_Minh` (mặc định: múi giờ của máy).
- `meta.daily.exampleIds` trong response cho biết ví dụ nào đã được dùng.

Thêm kiến thức: thêm cặp mới vào `daily-qa.json` (id duy nhất, `topic` thuộc danh
sách), rồi restart Web UI. Không thêm câu trùng với `eval/daily-cases.json`.

## Lớp 2 — Fine-tune LoRA

60 cặp chỉ đủ chạy thử pipeline. Để có tác dụng thật, cần khoảng 300–1000 cặp
được người kiểm duyệt. Viết thêm vào `training/data/extra.jsonl`, mỗi dòng:

```json
{"topic":"money","question":"...","answer":"..."}
```

```powershell
# 1. Tạo train/valid JSONL (tự loại câu trùng với bộ eval)
node training/build-dataset.mjs

# 2. Huấn luyện (trên máy có GPU / Colab)
pip install -r training/requirements.txt
python training/train_lora.py --epochs 3 --out training/out/daily-lora

# 3. Đổi adapter sang GGUF bằng script của llama.cpp (cùng phiên bản với llama-bin)
python llama.cpp/convert_lora_to_gguf.py training/out/daily-lora `
  --base-model-id Qwen/Qwen2.5-0.5B-Instruct --outfile models/daily-lora.gguf

# 4. Chạy thử với adapter (không ghi đè model gốc)
llama-bin\llama-server.exe -m models\qwen2.5-0.5b.gguf --lora models\daily-lora.gguf `
  --host 127.0.0.1 --port 3002 -c 4096
```

Model gốc phải là bản **Instruct** cùng kiến trúc với file GGUF đang dùng; kiểm tra
metadata của `models/qwen2.5-0.5b.gguf` trước khi gắn adapter.

## Đánh giá — bắt buộc trước khi giữ thay đổi

```powershell
node eval/run.mjs --dataset daily-cases.json --split holdout --label before --out eval/reports/daily-before.json
# ... bật few-shot / adapter ...
node eval/run.mjs --dataset daily-cases.json --split holdout --label after  --out eval/reports/daily-after.json
node eval/run.mjs --split development --label regression-after   # bộ 80 case gốc không được giảm
```

Chỉ giữ adapter khi bộ daily tăng điểm và bộ 80 case gốc không giảm, đặc biệt
không phát sinh critical fail (bịa dữ liệu thời gian thực, lời khuyên y tế nguy
hiểm). Giữ `models/qwen2.5-0.5b.gguf` gốc làm rollback.
