# NEW_FEATURE — MCP Local Diagnostics & Safe Tools

Ngày lập: 13/11/2026. Trạng thái: **M0–M3 đã triển khai trong mã; M4 đã có phần chính; M5 một phần. Chưa nghiệm thu toàn kế hoạch.**
Người thực hiện tất cả hạng mục kỹ thuật: GitHub Copilot trong workspace này.

Trạng thái hiện tại và các gate còn thiếu được ghi tại [docs/mcp-implementation.md](docs/mcp-implementation.md). Không đánh dấu acceptance hoàn tất trước Windows integration, MCP Inspector và load smoke 30 phút.

## 1. Quyết định và mục tiêu

Xây dựng **bộ chẩn đoán máy Windows có bằng chứng**, gồm snapshot CPU/RAM/ổ đĩa,
kiểm tra sức khỏe ba dịch vụ local, lịch sử số liệu, cảnh báo tại máy và báo cáo
chẩn đoán theo yêu cầu. AI sử dụng cùng dữ liệu và hợp đồng tool với dashboard,
không có đường thực thi đặc quyền riêng.

Không chỉ thêm nút/tool: phải sửa nền bảo mật và trạng thái lỗi trước khi cho AI
gọi tính năng mới. Các hành động đang có như mở app/dừng process phải được kiểm soát.

### Kết quả người dùng nhận được

- Hỏi “Máy đang chậm vì sao?” → snapshot có thời điểm lấy mẫu, dấu hiệu quan sát
  được và giới hạn kết luận; không tự suy ra nguyên nhân chắc chắn.
- Hỏi “Dịch vụ AI/MCP/UI có hoạt động không?” → kiểm tra từng dịch vụ local,
  phân biệt port mở với ứng dụng thực sự healthy.
- Dashboard có biểu đồ **số liệu thật**, lịch sử hữu hạn và cảnh báo không spam.
- Xem báo cáo chẩn đoán; xuất JSON/Markdown bằng thao tác rõ ràng.
- Tool nhạy cảm cần quyền và xác nhận; dữ liệu riêng tư không tự vào log.

### Không thuộc phiên bản đầu

Điều khiển máy từ Internet, remote shell tùy ý, tự sửa hệ thống, tự nâng quyền,
tự restart/stop Windows service, đọc toàn bộ nội dung file, đồng bộ cloud và
chẩn đoán phần cứng chuyên sâu. Không hứa phát hiện mọi nguyên nhân máy chậm.

## 2. Hiện trạng đã đọc từ mã nguồn

| Vị trí | Hiện trạng | Tác động lên kế hoạch |
|---|---|---|
| `mcp-system-monitor/server.js`, `src/config.js` | stdio mặc định; HTTP chỉ khi có `--http`; loopback mặc định; token local tự tạo | Launcher MCP HTTP dùng `--http`; LAN không được launcher/UI hỗ trợ |
| `src/tools/registry.js`, `src/tools/executor.js` | 9 read-only tools có schema; executor giới hạn timeout/concurrency; mutation và clipboard legacy bị từ chối | Tool nhạy cảm không có executor; confirmation flow không được triển khai |
| `src/collectors/`, `src/diagnostics/` | Snapshot, local health, process metadata tùy chọn và report có evidence/limitations | Windows integration thực tế còn pending |
| `src/metrics/`, `src/alerts/` | Sampling opt-in, history 24h, rules/events, retention và giới hạn DB/WAL | Load/retention chưa được đo 30 phút |
| `src/transports/http.js`, `web-ui/src/app/api/mcp/` | Streamable HTTP, auth HTTP APIs và server-side UI proxy | MCP Inspector và full UI acceptance còn pending |
| `mcp-servers.json`, `run.bat`, `lan.bat` | Stdio config dùng đường dẫn tương đối/cwd workspace; launcher local-only, kiểm tra port và không kill process | Kiểm chứng trên Windows thực tế còn pending |

Các nhận xét trên là khảo sát tĩnh. Chưa chạy MCP Inspector, chưa kiểm thử lệnh
Windows, chưa đo tải/DB. `/mcp` hiện có không được mặc nhiên coi là Streamable HTTP
đúng chuẩn chỉ vì nhận JSON-RPC. Xem thêm kế hoạch AI ở `IMPROVE_LOCAL_AI`.

## 3. Kiến trúc đích và nguyên tắc chung

```text
UI / AI / MCP client
       ↓ authenticated adapter (HTTP hoặc stdio đã cấu hình)
tool registry → schema validation → policy/confirmation → executor
       ↓                              ↓
collectors / diagnostics          redacted audit log
       ↓
bounded metrics store → alert evaluator → local dashboard
```

- Dùng một registry và executor cho mọi transport; không nhân đôi logic tool.
- Tách `stdio-only` và `http-only`; nếu cần combined phải cấu hình rõ, kiểm tra
  cổng, không vô tình mở HTTP khi client chỉ yêu cầu stdio.
- Mặc định localhost, read-only, không truy cập Internet để đo hệ thống.
- Tách tool quan sát thông thường, đọc dữ liệu nhạy cảm và tool có side effect.
- Thư viện sẵn có được ưu tiên; kiểm tra version SDK/Node trước khi chọn API.
- Trước khi sửa `web-ui`, đọc `web-ui/AGENTS.md` và tài liệu Next cục bộ theo hướng dẫn.

### Hợp đồng kết quả nội bộ v1

Mỗi lần thực thi có `requestId`, `schemaVersion`, `tool`, `status`, `capturedAt`,
`durationMs`, `data`, `warnings`, `error`. `status` thuộc `success`, `partial`,
`error`, `cancelled`; lỗi có `code`, `message`, `retryable`.

Mã lỗi tối thiểu: `INVALID_ARGUMENT`, `UNAUTHORIZED`, `FORBIDDEN`,
`CONFIRMATION_REQUIRED`, `NOT_FOUND`, `TIMEOUT`, `UNAVAILABLE`,
`PERMISSION_DENIED`, `INTERNAL_ERROR`.

- Adapter MCP chuyển sang `content`/`isError` theo SDK; HTTP trả envelope thống nhất.
- Tool báo lỗi trong data cũng phải là failure, không ghi success vì HTTP 200.
- Tương thích tạm với `/tools`, `/call` hiện tại qua adapter; contract tests bảo vệ UI.
- `capturedAt` là UTC ISO-8601; UI đổi múi giờ khi hiển thị. Đơn vị ghi trong schema.

## 4. Phạm vi tool mới

| Tool | Arguments dự kiến | Kết quả/giới hạn |
|---|---|---|
| `get_system_snapshot` | `includeProcesses=false`, `processLimit=5` (1–20) | CPU %, memory bytes, disk volumes, sample interval, warning thiếu quyền; không tự đọc clipboard |
| `get_local_service_health` | `services` trong `mcp`, `llama`, `web_ui` | Endpoint cố định từ config; timeout từng dịch vụ; `healthy/unhealthy/unreachable/unknown`; không nhận URL tùy ý |
| `get_metric_history` | `metric`, `from`, `to`, `limit` (1–300) | Tối đa 24 giờ; series có khoảng trống rõ ràng, không bịa điểm đo |
| `run_diagnostic_report` | `profile`: `slow_pc` hoặc `local_ai`; `includeProcesses=false` | Findings có severity, evidence, observedAt, recommendation, limitations; không tự thực hiện recommendation |

Giữ 9 tool cũ nếu không trái policy; thay đổi schema có version và adapter.
`search_files` chỉ tìm metadata trong root cho phép, không biến thành đọc file ngầm.
`get_services` Windows và `get_event_logs` để backlog sau MVP vì cần đánh giá quyền,
khối lượng dữ liệu và nguy cơ lộ thông tin; không nhầm với health của ba app local.

### Quy tắc đo đúng

- CPU tổng: delta idle/total; CPU process: delta CPU time trên khoảng lấy mẫu,
  chuẩn hóa theo logical CPUs, ghi rõ quy ước %. Giữ tên `cpuTimeSeconds` nếu
  vẫn trả số tích lũy; không dùng số đó thay cho `%`.
- Snapshot tái sử dụng mẫu/cache có thời hạn ngắn; nhiều client không tạo hàng loạt
  tiến trình PowerShell. Chỉ một collector chạy mỗi thời điểm.
- Lỗi quyền/ổ đĩa không sẵn sàng trả `partial` và cảnh báo, không thay bằng số 0.
- Core vật lý chỉ trả nếu đo được; nếu không, trả `null` và logical CPU riêng.

## 5. Dữ liệu, cảnh báo và dashboard

### Lưu trữ

- Migration có version cho `metric_samples`, `alert_rules`, `alert_events`;
  giữ `tool_calls` tương thích. Có backup trước migration, không drop dữ liệu cũ.
- MVP lưu CPU/RAM/volume summary; không lưu lịch sử command line/process/path
  mặc định. Không lưu raw clipboard, credential hay token xác thực.
- Sampling cấu hình được: mặc định 5 giây, bật/tắt rõ trong dashboard/config.
  Không bắt đầu nền chỉ vì client stdio khởi động.
- Retention đề xuất: metrics 24 giờ, audit/alerts 7 ngày; cleanup theo lô,
  index timestamp, giới hạn DB mục tiêu 100 MiB. WAL cũng phải được quan sát;
  khi vượt ngưỡng dừng ghi/cleanup và báo trạng thái, không hứa hard cap tuyệt đối.
- API history giới hạn thời gian/điểm; downsample nếu cần, không tải cả DB lên UI.

### Cảnh báo local

- Ví dụ mặc định: CPU > 90% hoặc RAM > 90% liên tục 30 giây; disk free < 10%.
  Đây là ngưỡng cảnh báo, không phải kết luận máy hỏng; cho phép tắt/đổi.
- State machine `normal → pending → firing → resolved`; hysteresis để tránh
  rung ngưỡng, cooldown 5 phút, missing sample không được tính thành bình thường.
- Chỉ hiển thị trong dashboard ở MVP; không email/webhook, không tự kill process.
- Clock lấy mẫu, timer và rule engine có adapter để test bằng fake clock.

### UI

- Phân biệt rõ dữ liệu thật, dữ liệu cũ, mất kết nối và khoảng trống.
- Hiển thị timestamp, đơn vị, khoảng lấy mẫu, lỗi collector và trạng thái retention.
- Bộ lọc history, cảnh báo, report có evidence và tải JSON/Markdown theo yêu cầu.
- Dùng local assets, không CDN. Render log qua text nodes/escape, không `innerHTML`
  cho trường do client/tool cung cấp. Polling có backoff, tạm dừng khi tab ẩn.

## 6. Bảo mật là điều kiện chặn phát hành

1. HTTP bind `127.0.0.1` mặc định. Launcher/UI chỉ local; không hỗ trợ LAN,
  bind public hoặc tunnel. Token chỉ ở server config,
   không `NEXT_PUBLIC_*`, không query string, không log hoặc gửi trong prompt.
2. Auth bao phủ API dữ liệu, tool call, history/export/clear log; xử lý xác thực
   dashboard qua proxy/session cùng origin, không nhúng token vào iframe URL.
   Kiểm tra Host/Origin, CSRF cho session cookie và chống DNS rebinding.
3. `GET` không thay đổi trạng thái. CORS không thay thế authentication.
   Giới hạn body 64 KiB, timeout và concurrency có cấu hình.
4. `open_app` theo allowlist. `open_edge` chỉ `http/https`, chạy bằng executable
   và argument list không qua shell. Test ký tự `&`, `|`, dấu nháy.
5. Mutation tools `open_edge`, `open_app`, `kill_process` và clipboard tool
  `get_clipboard` bị vô hiệu hóa trong phạm vi hiện tại. Không có confirmation
  flow; không nhận xác nhận qua prompt. Bật lại là thay đổi scope riêng.
6. Các tool read-only áp dụng schema/policy trên cả HTTP và stdio; không có
  confirmation ID vì hiện không có executor cho mutation.
7. Search root phải canonicalize/realpath, kiểm tra junction/symlink, giới hạn
   depth/result/time. Không cho truy cập ngoài allowlist bằng đường dẫn tuyệt đối.
8. Log chỉ metadata cần thiết, redact args/results nhạy cảm; retention áp dụng
   cả lỗi. Không dùng log chứa dữ liệu riêng làm tập huấn luyện tự động.

## 7. Kế hoạch triển khai do Copilot thực hiện

Các phase dưới đây phản ánh mã hiện tại, không phải kết quả nghiệm thu release.

| Phase | Việc thực hiện | File chính | Trạng thái |
|---|---|---|---|
| M0 — baseline | Test harness, fixtures, baseline/config checks và DB migration backup | `mcp-system-monitor/tests/`, `package.json`, `src/metrics/store.js` | Đã triển khai; runtime/Windows baseline chưa xác minh |
| M1 — safe core | Registry/schema, executor, auth, safe logging, HTTP/stdio, UI proxy | `server.js`, `src/tools/`, `src/security/`, `src/transports/`, `web-ui/src/app/api/mcp/` | Đã triển khai cho read-only tools; mutation/clipboard bị vô hiệu hóa, không có confirmation |
| M2 — diagnostics MVP | Snapshot, service health, report, timeout/concurrency/cache | `src/collectors/`, `src/diagnostics/`, registry | Đã triển khai; Windows integration chưa chạy |
| M3 — history/alerts | Migration, opt-in sampling, retention, history và alert engine | `src/metrics/`, `src/alerts/` | Đã triển khai; 30-minute load/DB-WAL measurement chưa chạy |
| M4 — giao diện | Dashboard/API metrics, history, alerts, rules, report/export và Web UI proxy | `dashboard.html`, `web-ui/src/app/`, API MCP | Phần chính đã có; full offline/UI acceptance chưa chạy |
| M5 — compatibility/release | Streamable HTTP, stdio config portable, launcher và docs | `server.js`, `mcp-servers.json`, `run.bat`, docs | Một phần đã triển khai; Inspector chưa chạy, Windows launch chưa nghiệm thu |

Thứ tự triển khai **M0 → M1 → M2 → M3 → M4 → M5** đã được thực hiện ở mức mã
theo các trạng thái trên. Kế hoạch chưa được nghiệm thu. `node:test`/SDK client
checks không thay thế Windows integration hoặc MCP Inspector.

## 8. Ma trận nghiệm thu

| Nhóm | Test phải có | Kết quả mong đợi |
|---|---|---|
| Registry | unknown tool, field lạ, sai kiểu, port 0/65536, limit âm/quá lớn | Từ chối trước executor; log không chứa payload nhạy cảm |
| Access | không token/sai token, origin lạ, API clear/export, URL ngoài allowlist | 401/403 phù hợp; không thực thi, không proxy tới đích tùy ý |
| Confirmation | Không áp dụng: mutation/clipboard tools bị vô hiệu hóa, confirmation chưa triển khai | Không có mutation executor; bật lại cần scope và kiểm thử riêng |
| Commands | URL metacharacters; app lạ; protected PID | Không shell injection; không mở/tắt ứng dụng ngoài chính sách |
| Data boundary | root traversal/junction escape, raw clipboard, markup trong caller | Không thoát root; không raw secret trong DB; dashboard hiển thị text |
| Measurement | fixture delta CPU, memory/disk, zero interval, permission denied | Số/đơn vị đúng fixture; thiếu dữ liệu là partial/error |
| Health/report | healthy port nhưng health fail; timeout từng service; evidence thiếu | Phân biệt đúng trạng thái; không kết luận quá mức dữ liệu |
| History | 24h boundary, limit 300, cleanup, restart, missing samples | Có giới hạn, không duplicate sampler, giữ gap |
| Alerts | threshold duration, hysteresis, cooldown, mất mẫu, restart | Không cảnh báo sớm/spam; trạng thái có thể giải thích |
| Transport | SDK client initialize/list/call/disconnect; MCP Inspector là gate riêng | SDK test có trong suite; Inspector chưa chạy, không tuyên bố pass |
| Offline/UI | ngắt Internet; resize; tab ẩn; MCP mất kết nối | Không request CDN; stale/error rõ, không giả dữ liệu mới |

**Pending:** chạy load smoke 30 phút với collector và dashboard; ghi số liệu RAM, DB/WAL,
latency p50/p95. Mục tiêu ban đầu cho tool đọc cache < 1 giây trên máy kiểm thử,
không tính lệnh Windows cần lấy mẫu. Đây là **mục tiêu**, không phải benchmark đã đo.
Nếu vượt, báo cáo và chỉnh sampling/cache; không che lỗi bằng cách tăng timeout vô hạn.

## 9. Rollout, rollback và liên kết AI

- Config hiện có: `MCP_METRICS_ENABLED` (mặc định tắt), `MCP_ALERTS_ENABLED`,
  `MCP_SAMPLING_INTERVAL_MS`, `MCP_BASE_URL` và server-only `MCP_AUTH_TOKEN`;
  khi không đặt token env, server/Next dùng `.local/mcp-token`. Không có flag
  `MCP_READ_ONLY`; các mutation/clipboard tools không được đăng ký executor.
- Giữ snapshot-only khi collector/history lỗi. Migration lỗi phải dừng ghi và
  báo lỗi; phục hồi bằng backup sau khi dừng server, không xóa DB để “sửa nhanh”.
- Không đổi format tất cả endpoints trong một lần; version/adapters có thời hạn
  và regression test. Cập nhật hướng dẫn khi bỏ adapter.
- Không yêu cầu người dùng xác nhận mutation trong phiên bản này vì các tool đó
  bị vô hiệu hóa. Windows/load/Inspector gates cần được chạy và ghi kết quả trước
  khi tuyên bố hoàn tất; không tự nâng quyền.
- `IMPROVE_LOCAL_AI` sở hữu intent router, context và cách AI trình bày kết quả;
  file này sở hữu tool registry/policy/envelope. Hai bên dùng cùng contract v1.
- Hợp đồng cấu hình M1/A1: Next server đọc `MCP_BASE_URL`, `MCP_AUTH_TOKEN`,
  `LLAMA_BASE_URL` từ môi trường server-only; ví dụ mặc định base URL là loopback.
  Browser gửi server/profile ID đã cho phép, không gửi URL/credential. Proxy chỉ
  gắn MCP token khi gọi đúng MCP origin; không chuyển tiếp token tới llama hoặc
  redirect (mặc định từ chối redirect). Stdio dùng quyền process/config local,
  không tái sử dụng browser session hoặc coi stdin là xác nhận mutation.
- Chủ sở hữu file dùng chung: MCP M1 sửa API MCP/status cho config/auth/allowlist;
  AI A1 nối chat vào client/config đó sau M1, không sửa song song cùng đoạn.
  AI A5 sở hữu tool evidence card tối thiểu trong `page.tsx`; MCP M4 bổ sung form
  động/history sau A5, giữ contract và regression. A5 không phụ thuộc UI M4.
- Hoàn tất khi tests + build/lint phạm vi thay đổi pass, kiểm tra Windows thực tế
  được ghi lại, giới hạn còn lại được công khai; không đánh dấu xong chỉ vì UI đẹp.

## 10. Backlog sau khi MVP được nghiệm thu

Windows Event Log có bộ lọc/quyền rõ ràng; danh sách Windows services read-only;
chẩn đoán I/O sâu; subscriptions bằng transport SDK chuẩn; export có lựa chọn
ẩn hostname/IP. Mọi thao tác remediation phải có đề xuất/policy/test riêng,
không tự động đưa vào phạm vi khi triển khai kế hoạch này.