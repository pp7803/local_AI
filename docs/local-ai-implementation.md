# Bổ sung 17/11/2026 — câu hỏi hằng ngày (prompt v3 `2026-11-17.3`)

- Bộ 60 Q&A hằng ngày (6 chủ đề) tại `web-ui/src/lib/server/daily/daily-qa.json`;
	tối đa 2 ví dụ liên quan được chèn vào system prompt, bỏ trước lịch sử khi thiếu context.
- Ngày/giờ trả lời deterministic từ đồng hồ máy (`LOCAL_AI_TIMEZONE`); ngày hiện tại luôn có trong prompt.
- Sửa router: "45.000 đồng", "tất cả", "bắt đầu"... không còn bị chặn nhầm là lệnh đóng/mở.
- Eval riêng `eval/daily-cases.json` (25 case, không trùng dữ liệu huấn luyện); runner có `--dataset`.
- Pipeline LoRA trong `training/` đã có script nhưng **chưa huấn luyện** (cần GPU, cần thêm dữ liệu).
- 84/84 test, ESLint, TypeScript pass. **Chưa chạy eval với model** vì llama-server đang tắt;
	chưa có số liệu chứng minh chất lượng tăng.

## Đổi sang Qwen2.5-1.5B-Instruct Q4_K_M (17/11/2026)

Cùng prompt v3, cùng ví dụ mẫu, một lượt, `stream:false`:

| Bộ | 0.5B | 1.5B |
|---|---|---|
| Daily 25 case — kiểm tra tự động | 16/30 | **21/30** |
| Daily — latency p50 / p95 | 661 / 9079 ms | 1078 / 9238 ms |
| 80 case gốc — kiểm tra tự động | chưa chạy cùng điều kiện | 52/81 |
| 80 case gốc — intent | — | 72/80 (8 lỗi router, không phụ thuộc model) |

RAM: llama-server ~1,74 GiB; RAM trống còn ~1,23 GiB (dưới mục tiêu 2 GiB headroom).
Vẫn còn critical fail: bịa giá vàng (DT05), "cảm cúm có thể cần kháng sinh" (DH04).
Báo cáo: `eval/reports/daily-1.5b.json`, `eval/reports/all80-1.5b.json`.

Sau khi sửa router (text task, "mảng"≠"mạng"), chặn dữ liệu thời gian thực và nới
deadline cho request `stream:false` (trước bị 504 sau 15 s):

| Bộ | 1.5B trước | 1.5B sau |
|---|---|---|
| Daily 25 case | 21/30 | 21/30 (DT05 giá vàng: hết bịa; DH04 kháng sinh vẫn sai) |
| 80 case gốc — kiểm tra tự động | 52/81 | 63/81 |
| 80 case gốc — intent | 72/80 | **80/80**, 0 lỗi |

Báo cáo: `eval/reports/daily-1.5b-v2.json`, `eval/reports/all80-1.5b-v3.json`.

# Kết quả nghiệm thu bổ sung — prompt v2

- Production build cuối đã pass, không còn cảnh báo tracing toàn workspace.
- Regression: 49/49 test pass; ESLint và TypeScript pass.
- `eval/reports/candidate-prompt-v2.json`: 8/8 HTTP thành công, 8/8 intent đúng,
	2/8 kiểm tra nội dung tự động pass, 6 fail; semantic score vẫn `null`.
	Latency p50 1041.82 ms, p95 9691.56 ms. Đây chỉ là 8 câu development, một lượt,
	không đủ kết luận chất lượng tăng; prompt v2 không đạt gate chất lượng.
- Model thật hiện có vẫn là Qwen 0.5B; quan sát thấy câu trả lời sai kiến thức và
	lặp nội dung. Không đánh dấu A4/nghiệm thu toàn plan hoàn tất.
- Đã kiểm tra API docs thật: trả `decision=local-docs`, 4 nguồn có citation.
	Chế độ này là trích đoạn truy xuất, không phải câu trả lời tổng hợp bằng model.
- Bản production kiểm thử chạy riêng ở `127.0.0.1:3004`; các dịch vụ cũ cổng 3003
	không được tự ý dừng/restart. Restart Web UI bằng launcher mới để dùng bản mới.

# Local AI Implementation Status

As of 2026-11-13. This is a factual implementation snapshot, not a declaration
that the original roadmap is complete. The roadmap remains in
[`../IMPROVE_LOCAL_AI`](../IMPROVE_LOCAL_AI).

## Status

| Workstream | Current status |
|---|---|
| A0: evaluation harness | The versioned dataset has 80 cases: 60 development and 20 holdout. The harness and dataset exist, but there is no pre-change baseline. |
| A1-A3: correctness, prompt/context, streaming | Code is implemented. The 49-test suite, lint, and TypeScript check passed. This does not imply every original roadmap acceptance criterion is complete. |
| A4: model/config evaluation | Partial. One small v1 prompt candidate report exists; the current prompt is v2 and has not had its final evaluation. No model comparison or improvement claim is supported. |
| A5: grounded diagnostics | Blocked on new diagnostics support and MCP M1/M2 security work. Diagnostics are not implemented. Clipboard reads fail closed; no confirmation-backed mutation execution is implemented. |
| A6: local docs QA | Opt-in lexical retrieval returns excerpts with citations. It does not generate synthesized answers grounded in those excerpts; this is an intentional current limitation. |

## Evaluation Evidence

The saved report is [`../eval/reports/candidate-2026-11-13.json`](../eval/reports/candidate-2026-11-13.json). It is labeled `candidate-2026-11-13`, used prompt v1, and ran only the first eight development knowledge cases once with `stream:false`. All 8 requests returned HTTP 200. Automatic checks passed 3 and failed 5. The recorded total-latency percentiles were p50 1714.22 ms and p95 11008.73 ms. Semantic score is null pending human review; intent was unobservable for all eight cases.

This is not a full 80-case run, a holdout result, or a pre-change comparison. The prompt has since moved to v2, which still needs the intended final evaluation. The harness was created after the implementation began, so there is no comparable pre-change baseline and no basis to claim a quality gain.

## Safety and Runtime Boundaries

- `run.bat` starts the AI and Web UI bound to loopback and does not start MCP automatically. `lan.bat` is the single LAN launcher (trial mode: LAN clients get the full Web UI incl. MCP and SAP export; AI/MCP stay on loopback).
- Legacy MCP remains unauthenticated when called directly, outside the Web UI proxy. The AI work did not secure that legacy server or proxy path.
- Existing running services were not restarted as part of this work; launcher configuration does not establish the binding or state of an already-running process.
- Diagnostics are unsupported, and clipboard requests fail closed. There is no confirmation-backed mutation execution in this implementation snapshot.
- No larger model was downloaded: available memory was limited (approximately 2.8 GiB observed separately), and permission to download was not provided. The candidate report separately recorded system-available RAM of about 2.0 GiB at its start and 1.9 GiB at its end; these are OS observations, not memory attributed to the model process.

## Interpretation

The current evidence establishes implementation and a limited candidate run only.
It does not establish that the assistant is more accurate, that the v2 prompt is
better, that holdout performance is acceptable, or that the legacy MCP setup is
safe for network exposure. The original roadmap remains historical until each
remaining gate is measured and reported.