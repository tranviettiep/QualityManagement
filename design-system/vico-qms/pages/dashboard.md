# Dashboard Page Overrides — VICO QMS (`ChairmanDashboardPage.tsx`)

> **Visual Reference:** `01-tong-quan-san-xuat.png` + `19-trung-tam-bao-cao-san-xuat.png` (XBuddy)

## Layout Zones

1. **Direct Canvas Header**: `22px` `Inter` bold `#101828` title + `13px` `#667085` subtitle on left; secondary `Làm mới` button + primary `#4F46E5` Indigo CTA on right.
2. **Zone 1 — 4-Column Operational & Alert Grid**:
   - Standard white card (`#FFFFFF`), soft rose alert card (`#FFF8F8` / `#FECACA`) for spec violations, soft cream warning card (`#FFFDF5` / `#FDE68A`) for pending `HDCN` & open tickets, and AI monthly budget card (`<= 300 USD`).
3. **Zone 2 — 4-Column Pastel Summary Strip**:
   - `#EFF4FF` (Blue), `#ECFDF3` (Mint), `#F9F5FF` (Lavender), `#FFF6ED` (Peach) with `40x40px` white icon tiles and non-summed operational counts.
4. **Zone 3 — 3 Independent Workshop Evaluation Cards (`NL1`, `GCCK`, `Hoàn thiện`)**:
   - Strictly separate `% Hỏng` (solid rose line + circle markers) and `% Xử lý` (dashed amber line + square markers).
5. **Zone 4 — Hotspot Table (`8 cols`) + `15h–17h` Action Cards (`4 cols`)**:
   - Sentence-case `#F9FAFB` table header, `#4F46E5` clickable product codes, and soft dot status pills.
