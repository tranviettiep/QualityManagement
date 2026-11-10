# Design System Master File — VICO QMS (XBuddy Enterprise UI Alignment)

> **Visual Reference**: XBuddy (`ENTERPRISE OS BY AI`) — Clean Modern Enterprise Manufacturing & Quality OS
> **Principle**: Match XBuddy's exact color palette, Inter typography, sidebar/topbar chrome, pastel summary strip, underline tabs, and borderless-row tables while strictly preserving 100% of VICO QMS domain content and rules.

---

## 1. Color Tokens

| Role | Hex | Usage |
| :--- | :--- | :--- |
| **Primary (Indigo-Violet)** | `#4F46E5` / `#5046E5` | Active sidebar pill, primary CTA buttons, active underline tabs, clickable product codes |
| **Primary Hover** | `#4338CA` | Hover state for primary buttons & links |
| **Sidebar Surface** | `#1B2335` (`#161D2C` header/footer) | Left navigation rail (`248px` expanded, `64px` mini) |
| **Canvas Background** | `#F8F9FB` | Ultra-clean off-white main workspace canvas |
| **Card Surface** | `#FFFFFF` | Standard cards (`rounded-xl`, `border-[#EAECF0]`) |
| **Warning Card Tint** | `#FFFDF5` (`border-[#FDE68A]`) | Pending `HDCN` reissues, open tech tickets, elevated `% Xử lý` |
| **Critical Card Tint** | `#FFF8F8` (`border-[#FECACA]`) | Spec violations (`BM.KTCN.04.02`), night anomalies, elevated `% Hỏng` |
| **Pastel Summary Strip** | `#EFF4FF` / `#ECFDF3` / `#F9F5FF` / `#FFF6ED` | 4-column non-summed operational summary strip |
| **User Avatar Badge** | `#16A34A` | Circular Emerald initials badge in sidebar footer & topbar |
| **Foreground / Muted** | `#101828` / `#667085` | Primary ink & secondary labels |

---

## 2. Typography

- **Primary Sans (`--font-sans`)**: `Inter` (`400`, `500`, `600`, `700`, `800`) — used for all headings, UI labels, tables, and large bold KPI numerals (`tabular-nums`).
- **Monospace (`--font-mono`)**: `JetBrains Mono` (`400`, `500`, `600`) — used for `⌘K` keycaps and technical metadata tags.

---

## 3. Core Presentation Rules

1. **Page Header**: Placed directly on `#F8F9FB` canvas (`22px` bold `#101828` title + `13px` `#667085` subtitle on left; solid `#4F46E5` primary CTA button on right).
2. **Sub-Navigation**: Horizontal **Underline Tabs** (`border-b border-[#EAECF0]`, active tab `border-b-2 border-[#4F46E5] text-[#4F46E5] font-semibold`).
3. **Tables**: Sentence-case subtle headers (`bg-[#F9FAFB] text-[12px] font-semibold text-[#475467]`), hairline row dividers (`divide-[#F2F4F7]`), Indigo `#4F46E5` code links, and soft dot status pills (`• Cần NCCN`, `• Đạt mục tiêu`).
4. **VICO QMS Domain Invariant**: Never sum or average `% Hỏng` (scrap) or `% Xử lý` (rework) across different evaluation workshops (`Nhiệt luyện 1`, `Gia công cơ khí`, `Hoàn thiện`).
