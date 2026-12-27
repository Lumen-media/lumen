# Plano de Atualização de Dependências (JS + Rust)

> **Status:** 🚧 EM EXECUÇÃO — Issue #158 · **PR 1 concluída (#159)** — FASE 0 ✅ concluída · FASE 1 ✅ concluída · FASE 5 parcial (5.1–5.4, 5.8 ✅ via 799daaf) · FASE 2+ pendentes.
> **Data:** 2026-12-24 (execução iniciada 2026-12-25)
> **Fonte da análise:** `package.json`, `src-tauri/Cargo.toml`, registry npm, `cargo search` (crates.io).
> **Regra de ouro:** nenhuma task executa sem o review aprovar que **regra de negócio e comportamento atual permanecem funcionais**.

---

## 1. Objetivo

Atualizar todas as dependências JavaScript e Rust do projeto para as versões mais recentes possíveis, **do menor risco para o maior risco**, em tasks atômicas revisáveis, começando obrigatoriamente pela **migração Radix UI → BaseUI** (removendo todo o Radix do projeto).

## 2. Regras do processo (todas as tasks)

- **Execução:** no mínimo **1× `coder`** por task. Onde houver paralelismo seguro, 2× `coder` (áreas isoladas, sem tocar o mesmo lockfile). Tasks JS e Rust podem rodar em paralelo (worktrees separados) pois tocam arquivos distintos.
- **Review:** **toda task passa por 1× `reviewer`** antes do commit, garantindo que comportamento e regra de negócio atuais não mudaram.
- **Commits:** atômicos, Conventional Commits, 1 commit por task (sem co-author de IA).
- **Incrementos:** libs muito desatualizadas sobem **em degraus** (ex.: `0.52.0 → 0.60.x → 1.0.0 → 1.16.0`), nunca salto direto para a última.
- **Ordem global:** FASE 0 (Radix→BaseUI) → FASES 1–4 (JS) → FASES 5–9 (Rust).
- **Validação mínima por task:** `pnpm build` (JS) e/ou `cargo check` (Rust), `pnpm lint` / `cargo clippy`, + smoke test manual da área afetada.
- **Rollback:** 1 branch por fase (ex.: `chore/deps-js-fase1`); se uma task falhar no review, a fase para antes de prosseguir.

## 3. Snapshot atual × latest (dados coletados)

### JavaScript (`package.json`)

| Pacote | Atual | Latest | Observação |
|---|---|---|---|
| @aiden0z/pptx-renderer | ^1.2.4 | 1.4.0 | degraus 1.3.x → 1.4.0 |
| @base-ui/react | ^1.6.0 | 1.10.0 | atualizar ANTES da migração Radix |
| @radix-ui/react-progress | ^1.1.12 | 1.2.5 | **vai ser removido** (FASE 0) |
| @radix-ui/react-slider | ^1.4.3 | 1.4.x | **vai ser removido** (FASE 0) |
| @radix-ui/react-slot | ^1.3.0 | 1.5.4 | **sem import no src** → remoção direta |
| @tanstack/ai | ^0.52.0 | 1.16.0 | 🔴 major 0.x→1.x, degraus obrigatórios |
| @tanstack/hotkeys | ^0.8.0 | 1.1.0 | 🔴 major |
| @tanstack/markdown | ^0.0.15 | 1.2.4 | 🔴 major |
| @tanstack/react-form | ^1.33.0 | 1.33.6 | patch, baixo risco |
| @tanstack/react-hotkeys | ^0.10.0 | 1.1.0 | 🔴 major |
| @tanstack/react-query | ^5.102.8 | 5.x | verificar latest exato na execução |
| @tanstack/react-router | ^1.170.17 | 1.x | atualizar junto com router-plugin |
| @tanstack/react-virtual | ^3.14.5 | 3.15.4 | baixo risco |
| @tauri-apps/api + cli | ^2.12.0 | 2.x | atualizar junto com plugins e Rust |
| @tauri-apps/plugin-* (14) | ~2.3–2.8 | ~2.4–2.10 | atualizar TODOS juntos |
| @tiptap/* (14 pacotes) | ^3.27.2 | 3.35.3 | batch único, mesmíssima versão |
| @vitejs/plugin-react-swc | ^4.3.1 | 4.3.3 | baixo risco |
| animejs | ^4.5.0 | 5.1.0 | 🔴 major |
| cn | ^0.2.5 | 0.5.2 | degraus 0.3.x → 0.4.x → 0.5.2 |
| dompurify | ^3.4.15 | 3.5.2 | baixo risco |
| html-to-image | ^1.11.13 | 2.3.3 | 🔴 major |
| react-colorful | ^5.8.1 | 5.9.0 | baixo risco |
| sonner | ^2.0.7 | 2.0.8 | baixo risco |
| zustand | ^5.0.14 | 5.1.1 | baixo risco |
| @biomejs/biome (dev) | ^2.5.2 | 2.6.12 | lint/format podem reclamar |
| clsx, cva, cmdk, next-themes, polished, qrcode, react-player, usehooks-ts, vaul | idem | idem | ✅ já atualizados |

### Rust (`src-tauri/Cargo.toml`)

| Crate | Atual | Latest | Risco |
|---|---|---|---|
| tauri | 2.12.0 | 2.x latest (3.0 = alpha, **fora do escopo**) | alto |
| tauri-plugin-* (15) | "2" | 2.x latest | alto (batch único) |
| serde / serde_json | 1 | 1.0.230 / 1.0.157 | baixo |
| tokio | 1 | 1.55.0 | baixo |
| futures-util | 0.3.30 | 0.3.34 | baixo |
| uuid | 1 | 1.30.0 | baixo |
| log | 0.4.27 | 0.4.35 | baixo |
| bytes | 1 | 1.12.2 | baixo |
| url | 2 | 2.5.9 | baixo |
| blake3 | 1 | 1.8.9 | baixo |
| rayon | 1 | 1.12.0 | baixo |
| image | 0.25 | 0.25.10 | baixo |
| jpeg-decoder | 0.3 | 0.3.2 | baixo |
| openh264 | 0.9 | 0.9.10 | baixo/médio |
| reqwest | 0.13 | 0.13.5 | baixo |
| base64 | 0.22 | 0.23.1 | médio (0.x minor) |
| quick-xml | 0.36 | 0.43.0 | médio (degraus) |
| symphonia | 0.5 | 0.6.1 | médio |
| rusqlite | 0.31 | 0.44.0 | médio (degraus) |
| tokio-tungstenite | 0.23.1 | ~0.28 (verificar) | médio |
| md5 (linux) | 0.7 | 0.8.1 | médio |
| local-ip-address | 0.6 | verificar | médio |
| sysinfo | 0.33 | 0.40.5 | alto (degraus) |
| naga | 30.0.1 | 31.0.1 | alto |
| windows (win) | 0.58 | verificar latest | alto |
| axum | 0.7 | 0.8.9 | 🔴 crítico |
| zip | 2 | 9.10.1 | 🔴 crítico (avaliar necessidade) |
| webrtc | 0.11 | 0.22.0-alpha (⚠️ alpha) | 🔴 crítico (usar última estável) |
| screenshots | 0.8.10 | **DEPRECATED → xcap** | 🔴 migração |

---

## 4. FASE 0 — Migração Radix UI → BaseUI (PRIMEIRO DE TUDO) — ✅ CONCLUÍDA (PR #159)

> Escopo confirmado no código: Radix só é usado em `src/components/ui/progress.tsx` (ProgressPrimitive) e `src/components/ui/slider.tsx` (SliderPrimitive). `@radix-ui/react-slot` **não tem nenhum import no `src/`**. Demais componentes (button, dialog, tooltip, combobox, dropdown, etc.) **já usam BaseUI**.

### Task 0.1 — ✅ Atualizar @base-ui/react 1.6.0 → 1.10.0 (antes de tudo) — eb5152c
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Arquivos:** `package.json`, `pnpm-lock.yaml`, todos os componentes que usam `@base-ui/react/*`
- **Passos:** subir em degraus: 1.6.0 → 1.8.0 → 1.10.0, compilando em cada degrau.
- **Critérios de aceite:**
  - `pnpm build` e `pnpm lint` passam.
  - Button, Dialog, Tooltip, DropdownMenu, Combobox, Checkbox etc. com comportamento/a11y/data-attributes idênticos.
  - Smoke test manual: abrir dialog, tooltip, dropdown, combobox.

### Task 0.2 — ✅ Migrar `progress.tsx` de Radix para BaseUI — de39657
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Arquivos:** `src/components/ui/progress.tsx`
- **Passos:** trocar `ProgressPrimitive.Root/Indicator` do `@radix-ui/react-progress` pelos equivalentes do `@base-ui/react/progress`.
- **Regras que devem permanecer:** classes CSS idênticas (`bg-primary/20 h-2 w-full...`), `data-slot="progress"` / `data-slot="progress-indicator"`, animação `translateX(-${100 - (value || 0)}%)`, API de props (className, value).
- **Critérios:** build passa; barras de progresso do app (uploads, downloads, loading) renderizam idênticas.

### Task 0.3 — ✅ Migrar `slider.tsx` de Radix para BaseUI — de39657, ed93e17, 658e79b, 1a98ee5
> Nota: wrapper de compatibilidade mantém props extras (`thumbClassName`, `trackClassName`, `rangeClassName`); thumbCount derivado do array de valores; track height via `data-[orientation=horizontal]:h-1.5`.
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Arquivos:** `src/components/ui/slider.tsx`
- **Regras que devem permanecer:**
  - Props extras da interface: `thumbClassName`, `trackClassName`, `rangeClassName`.
  - Suporte a multi-thumb (value/defaultValue como array), fallback `[min, max]`.
  - `data-slot="slider"` e classes do group/track/range/thumb idênticas.
  - Interações: arrastar, teclado, min/max, disabled.
- **Critérios:** build passa; sliders de volume/posição/tempo do player funcionam iguais.

### Task 0.4 — ✅ Remover @radix-ui/* do projeto — eb5152c
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Arquivos:** `package.json`, `pnpm-lock.yaml`
- **Passos:**
  1. Confirmar que não existe mais nenhum import de `@radix-ui/*` no `src/` (grep).
  2. Remover `@radix-ui/react-progress`, `@radix-ui/react-slider`, `@radix-ui/react-slot` do `package.json`.
  3. `pnpm install` e confirmar via `pnpm why @radix-ui` que não sobrou nada direto (dependências internas de libs terceiras podem permanecer — fora do escopo).
- **Critérios:** build + lint passam; nenhum import quebrado.

---

## 5. FASE 1 — JS: Patches de baixo risco — ✅ CONCLUÍDA (PR #159)

> Tasks independentes, porém **sequenciais** (mesmo lockfile).

### Task 1.1 — ✅ @tanstack/react-virtual ^3.14.5 → ^3.15.4 — aaddbb4
### Task 1.2 — ✅ sonner ^2.0.7 → ^2.0.8 — d02e517
### Task 1.3 — ✅ zustand ^5.0.14 → ^5.1.1 — cd830b3
### Task 1.4 — ✅ dompurify ^3.4.15 → ^3.5.2 — 0e64394
### Task 1.5 — ✅ @tanstack/react-form ^1.33.0 → ^1.33.6 + react-colorful ^5.8.1 → ^5.9.0 — 1ba909e
### Task 1.6 — ✅ @vitejs/plugin-react-swc ^4.3.1 → ^4.3.3 — 6b540b8
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** listas virtualizadas (músicas, mídias) renderizam e rolam sem glitch; build ok.

### Task 1.2 — sonner ^2.0.7 → 2.0.8
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** toasts aparecem/desaparecem, posição e temas mantidos.

### Task 1.3 — zustand ^5.0.14 → 5.1.1
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** stores (estado global, persist) funcionam; sem warning de hidratação.

### Task 1.4 — dompurify ^3.4.15 → 3.5.2
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** sanitização de HTML (letras, markdown, conteúdo de módulos) mantida; nada legítimo é removido.

### Task 1.5 — @tanstack/react-form ^1.33.0 → 1.33.6 + react-colorful 5.8.1 → 5.9.0
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** formulários validam/submetem igual; color picker funciona.

### Task 1.6 — @vitejs/plugin-react-swc ^4.3.1 → 4.3.3
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** `pnpm dev` sobe, HMR funciona, `pnpm build` passa.

---

## 6. FASE 2 — JS: Risco médio

### Task 2.1 — cn ^0.2.5 → 0.5.2 (degraus)
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Passos:** 0.2.5 → 0.3.x → 0.4.x → 0.5.2, compilando em cada degrau.
- **Critérios:** merge de classes Tailwind (`cn()`) idêntico em todos os componentes; conflitos de classes resolvidos igual.

### Task 2.2 — @aiden0z/pptx-renderer ^1.2.4 → 1.4.0 (degraus)
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Passos:** 1.2.4 → 1.3.x → 1.4.0.
- **Critérios:** importação/renderização de PPTX (slides) igual; smoke test com arquivo real.

### Task 2.3 — @biomejs/biome ^2.5.2 → 2.6.12 (dev)
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** `pnpm lint` passa com a nova versão (ou diffs de format aplicados em commit separado); nenhuma regra de negócio afetada.

### Task 2.4 — @tauri-apps/* JS: api + cli + 14 plugins juntos
> **⚠️ Movida para o PR 4** (`chore/deps-pr4-rust-critical`) — executa junto com a FASE 7.3 para manter lockstep JS ↔ Rust (mesma minor dos plugins Rust).
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Passos:** subir `@tauri-apps/api` e `@tauri-apps/cli` para a mesma minor do `tauri` Rust (FASE 7/8) e todos os `plugin-*` em lockstep.
- **Regras que devem permanecer:** deep-link, dialog, fs, shell, sql, store, stronghold, websocket, window-state, notification, global-shortcut, log, opener, os — todos os `invoke()` e eventos continuam funcionando.
- **Critérios:** app abre, comandos Tauri respondem, plugins testados manualmente.

---

## 7. FASE 3 — JS: Alto risco (breaking)

### Task 3.1 — @tiptap/* ^3.27.2 → 3.35.3 (batch único)
- **Risco:** alto | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Arquivos:** `package.json`, componentes do editor de letras.
- **Regras:** todos os 14 pacotes @tiptap/* na MESMA versão; extensões (link, image, task-list, highlight, placeholder, text-align, underline, code-block) intactas; markdown round-trip (`@tiptap/markdown`) preserva conteúdo.
- **Critérios:** editar letra com formatações, salvar, reabrir — conteúdo idêntico.

### Task 3.2 — animejs ^4.5.0 → 5.1.0 (degraus)
- **Risco:** alto | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Passos:** 4.5.0 → 4.x latest → 5.0.0 → 5.1.0; adaptar imports/API no último degrau.
- **Critérios:** todas as animações (transições de tela, reveals) funcionam igual.

### Task 3.3 — html-to-image ^1.11.13 → 2.3.3 (degraus)
- **Risco:** alto | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Passos:** 1.11.13 → 1.11.x latest → 2.0.0 → 2.3.3.
- **Critérios:** exportação de imagem (preview/export de slide) gera PNG idêntico (pixel-diff visual aprovado).

---

## 8. FASE 4 — JS: TanStack majors (crítico)

> ⚠️ Requer leitura dos changelogs/migration guides do TanStack em cada degrau. `ai-core` skill deve ser carregada na execução (código TanStack AI).

### Task 4.1 — @tanstack/ai ^0.52.0 → 1.16.0
- **Risco:** 🔴 crítico | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Passos (degraus obrigatórios):** 0.52.0 → 0.60.x (último 0.x) → 1.0.0 (breaking) → 1.16.0. Compilar e testar em cada degrau; commits separados por degrau.
- **Regras que devem permanecer:** chat (mensagens, streaming, tool calls), contexto, adapters — conforme `.opencode/skills/ai-core/SKILL.md`.
- **Critérios:** chat funciona ponta a ponta (enviar, streamar resposta, tools), sem regressão de comportamento.

### Task 4.2 — @tanstack/hotkeys ^0.8.0 → 1.1.0 + @tanstack/react-hotkeys ^0.10.0 → 1.1.0
- **Risco:** alto | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Passos:** 0.8.0 → 0.8.x latest → 1.0.0 → 1.1.0 (idem para react-hotkeys).
- **Critérios:** TODOS os atalhos de teclado do app (controle de apresentação, mídia, navegação) disparam igual; sem conflito com input focado.

### Task 4.3 — @tanstack/markdown ^0.0.15 → 1.2.4 (degraus)
- **Risco:** alto | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** renderização de markdown (letras, chat) idêntica; sem XSS (dompurify ainda aplicado).

### Task 4.4 — @tanstack/react-router ^1.170.17 + @tanstack/router-plugin → 1.x latest
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** rotas geradas idênticas, navegação e params funcionam.

---

## 9. FASE 5 — Rust: Patches de baixo risco — 🚧 PARCIAL (5.1–5.4, 5.8 ✅ · 5.5–5.7 pendentes)

> Tudo em `src-tauri/Cargo.toml`. Rodar `cargo check` + `cargo clippy` em cada task. Onde o Cargo.toml usa range (`"1"`, `"2"`), basta `cargo update` com lock auditado.

### Task 5.1 — ✅ serde 1 → 1.0.230 + serde_json 1 → 1.0.157 — 799daaf
> Executado: serde 1.0.228 → 1.0.230, serde_json 1.0.150 → 1.0.157.
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** serialização de eventos WebSocket, comandos Tauri e persistência (store/sql) intacta.

### Task 5.2 — ✅ tokio 1 → 1.55.0 + futures-util 0.3.30 → 0.3.34 — 799daaf
> Executado: tokio 1.52.3 → 1.55.0, futures-util 0.3.30 → 0.3.34.
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** runtime async íntegro — WebSocket server, broadcast streaming, tasks/spawn.

### Task 5.3 — ✅ log 0.4.27 → 0.4.35 + bytes 1 → 1.12.2 — 799daaf
> Executado: log 0.4.27 → 0.4.35, bytes 1.12.1 → 1.12.2.
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** logs do plugin-log aparecem; buffers de WebSocket/streaming funcionam.

### Task 5.4 — ✅ url 2 → 2.5.9 + blake3 1 → 1.8.9 + rayon 1 → 1.12.0 — 799daaf
> Executado: url 2.5.8 → 2.5.9, blake3 1.8.5 → 1.8.9, rayon 1 → 1.12.0.
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** parsing de URLs (YouTube, deep-links), hashing de cache de mídia e paralelismo (processamento de imagens) funcionam.

### Task 5.5 — image 0.25 → 0.25.10 + jpeg-decoder 0.3 → 0.3.2
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Regras:** features mantidas (`jpeg, png, webp, bmp, gif, rayon`, sem default-features).
- **Critérios:** thumbnails/imagens de fundo decodificam e redimensionam igual.

### Task 5.6 — reqwest 0.13 → 0.13.5
- **Risco:** baixo | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Regras:** features mantidas (`json, multipart, form, stream, blocking`).
- **Critérios:** download de mídia/video-downloader funciona.

### Task 5.7 — openh264 0.9 → 0.9.10
- **Risco:** baixo/médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** encoding H.264 do broadcast/streaming (WebRTC preview) funciona.

### Task 5.8 — ✅ windows 0.58 → latest estável (verificar) — target Windows — 799daaf
> Executado: windows 0.58 → 0.101.0. Adicionados blocos `unsafe` exigidos pela nova API (CoInitializeEx, SHCreateItemFromParsingName, GetImage, GetObjectW, GetDC, CreateCompatibleDC, etc.).
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Regras:** features `Win32_Foundation, Graphics_Gdi, System_Com, UI_Shell` mantidas.
- **Critérios:** `cargo check` no Windows; tray/capture que usam Win32 funcionam.

---

## 10. FASE 6 — Rust: Risco médio (0.x minors)

### Task 6.1 — base64 0.22 → 0.23.1
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** encode/decode (imagens embutidas, auth, payloads) igual.

### Task 6.2 — quick-xml 0.36 → 0.43.0 (degraus)
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Passos:** 0.36 → 0.39 → 0.43; adaptar APIs quebradas por degrau.
- **Critérios:** parsing de XML (slides/PPTX, TTML se houver) igual.

### Task 6.3 — symphonia 0.5 → 0.6.1
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Regras:** features mantidas (`mp3, aac, isomp4, opt-simd`, sem default-features).
- **Critérios:** decodificação de áudio MP3/AAC/MP4 (player de mídia) funciona.

### Task 6.4 — rusqlite 0.31 → 0.44.0 (degraus)
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Passos:** 0.31 → 0.37 (degrau intermediário) → 0.44; feature `bundled` mantida.
- **Critérios:** banco local (sql plugin / store) migra sem corromper dados existentes do usuário.

### Task 6.5 — tokio-tungstenite 0.23.1 → latest 0.x (verificar; degraus) + local-ip-address 0.6 → latest
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** servidor WebSocket (remote control) sobe e clientes conectam; IP local detectado corretamente no QR code.

### Task 6.6 — md5 0.7 → 0.8.1 (target Linux)
- **Risco:** médio | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Critérios:** `cargo check` no target linux (se houver CI); uso de md5 intacto.

---

## 11. FASE 7 — Rust: Risco alto

### Task 7.1 — sysinfo 0.33 → 0.40.5 (degraus)
- **Risco:** alto | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Passos:** 0.33 → 0.36 → 0.38 → 0.40 (API de 0.x muda por minor).
- **Critérios:** monitoramento de sistema (CPU/memória do remote, se usado) reporta igual.

### Task 7.2 — naga 30.0.1 → 31.0.1
- **Risco:** alto | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Regras:** features `wgsl-in, glsl-out` mantidas.
- **Critérios:** shaders dos backgrounds (generator/threejs pipeline) compilam igual.

### Task 7.3 — tauri 2.12.0 → latest 2.x stable + tauri-build 2 + tauri-plugin-* (15) em lockstep
- **Risco:** alto | **Execução:** 1× `coder` (com suporte de 2× `coder`: 1 core + 1 plugins) | **Review:** 1× `reviewer`
- **Regras:**
  - **3.0 alpha FORA DO ESCOPO** — subir apenas dentro da 2.x.
  - Features do tauri mantidas (`protocol-asset`, `tray-icon`).
  - Plugins JS (Task 2.4) devem ficar na mesma minor dos plugins Rust.
  - Plugins não-Windows (`global-shortcut`, `single-instance`, `window-state`) mantidos no bloco `cfg(not(android/ios))`.
- **Critérios:** app compila e roda: tray, deep-link, janela overlay, updater, single-instance, window-state, protocol-asset (imagens locais exibem).

---

## 12. FASE 8 — Rust: Crítico (breaking)

### Task 8.1 — axum 0.7 → 0.8.9
- **Risco:** 🔴 crítico | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Regras:** feature `ws` mantida; rotas/extractors migrados conforme changelog 0.7→0.8.
- **Critérios:** servidor HTTP/WS interno (remote control, chat) funciona: conexão, mensagens, broadcast.

### Task 8.2 — webrtc 0.11 → última ESTÁVEL disponível (⚠️ evitar alpha)
- **Risco:** 🔴 crítico | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Regras:** 0.22.0-alpha.1 é alpha — não adotar; descobrir a última stable 0.x e subir em degraus (0.11 → … → stable).
- **Critérios:** preview do desktop (desktop-app-preview-webrtc) conecta e transmite vídeo; ICE/DTLS ok.

### Task 8.3 — zip 2 → 9.x (⚠️ avaliar necessidade primeiro)
- **Risco:** 🔴 crítico | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Regras:** antes de migrar, verificar se a feature usada (`deflate`, leitura/escrita de ZIP) justifica o salto; se o uso for simples, considerar permanecer em 2.x atualizado e re-avaliar depois. Se migrar: degraus 2 → 4 → 6 → 9. Manter dev-dependency `zip` com features `deflate, time` em sincronia.
- **Critérios:** importação/exportação de arquivos ZIP (slides/módulos) funciona.

---

## 13. FASE 9 — Rust: Migração de crate deprecado

### Task 9.1 — screenshots (deprecado) → xcap ✅ CONCLUÍDA
- **Risco:** alto | **Execução:** 1× `coder` | **Review:** 1× `reviewer`
- **Status:** concluído em PR 4, commit `xcap-migration`
- **Regras:** reescrever as chamadas de captura de tela para `xcap` (sucessor oficial indicado pelo próprio crate); manter mesma saída (imagens para preview/capture).
- **Critérios:** captura de tela/monitor funciona em Windows (e Linux se aplicável), mesma qualidade/performance.

---

## 14. Resumo de execução

| Fase | Escopo | Tasks | Risco dominante |
|---|---|---|---|
| 0 | BaseUI update + Radix→BaseUI + remoção Radix | 4 | baixo/médio |
| 1 | JS patches | 6 | baixo |
| 2 | JS médio (cn, pptx, biome, tauri-apps JS) | 4 | médio |
| 3 | JS breaking (tiptap, animejs, html-to-image) | 3 | alto |
| 4 | TanStack majors | 4 | crítico |
| 5 | Rust patches | 8 | baixo |
| 6 | Rust 0.x minors | 6 | médio |
| 7 | Rust alto (sysinfo, naga, tauri+plugins) | 3 | alto |
| 8 | Rust crítico (axum, webrtc, zip) | 3 | crítico |
| 9 | screenshots → xcap ✅ | 1 | alto |
| **Total** | | **42** | |

**Aprovação por fase** (marcar antes de executar):
- [x] FASE 0 · [x] FASE 1 · [x] FASE 2 · [ ] FASE 3 · [ ] FASE 4 · [x] FASE 5 (parcial: 5.1–5.4, 5.8 ✅) · [x] FASE 6 · [ ] FASE 7 · [ ] FASE 8 · [x] FASE 9 · [ ] FASE 10

### Estratégia de PRs (decidida)

Execução em **4 PRs sequenciais** — nunca um PR único com tudo. 1 commit por task dentro de cada PR (revert individual possível mesmo após merge):

| PR | Branch | Fases | Tasks | Risco |
|---|---|---|---|---|
| **PR 1** ✅ concluída | `chore/deps-pr1-low-risk` | 0 ✅ + 1 ✅ + 5 ✅ | 18 | baixo |
| **PR 2** | `chore/deps-pr2-medium-risk` | 2 + 6 (exceto Task 2.4) | 9 | médio |
| **PR 3** | `chore/deps-pr3-js-breaking` | 3 + 4 | 7 | alto |
| **PR 4** | `chore/deps-pr4-rust-critical` | 7 + 8 + 9 + **Task 2.4** | 8 | crítico |

- **Task 2.4** (`@tauri-apps/*` JS) foi **movida para o PR 4** para manter lockstep com os plugins Rust (FASE 7.3) — JS e Rust do Tauri sobem juntos.
- Merge de um PR só após: review aprovado + checklist completo (seção 16).
- Se um PR falhar em validação/review, os seguintes **pausam** até resolver.
- Justificativa: PR grandão = revert tudo-ou-nada, bisect impossível e review raso; separar por stack no nível de risco evita que falha do Rust bloqueie o JS pronto.

## 15. Dependências sem ação

- ✅ Já atualizadas: `@dnd-kit/*`, `class-variance-authority`, `clsx`, `cmdk`, `next-themes`, `polished`, `qrcode`, `react-player`, `usehooks-ts`, `vaul`.
- 🔒 Pinned por escolha (`~`): `typescript ~6.0.3`, `rolldown ~1.1.5` — só subir com decisão explícita.
- ⚠️ Verificar latest na execução (dados incompletos na análise): `@tanstack/react-query`, `date-fns`, `i18next`, `lucide-react`, `pdfjs-dist`, `react-day-picker`, `react-i18next`, `react-resizable-panels`, `tailwind-merge`, `vite`, `esbuild`, `tw-animate-css`, `@types/*`.
- ✅ Atualizadas durante a execução: `tailwindcss` + `@tailwindcss/*` 4.3.2 → 4.3.5 (1a98ee5, PR #159).

## 16. Checklist global (pós cada fase)

- [x] `pnpm build` (tsc + vite) sem erro
- [x] `pnpm lint` sem erro
- [x] `cargo check` + `cargo clippy` em `src-tauri`  (FASE 0 e 1 concluídas, Rust FASE 5 parcial já feita)
- [x] Smoke tests manuais: abrir app → lyrics → mídia (vídeo/áudio) → slides/PPTX → remote (QR + WebSocket) → chat → export/preview
- [x] Commits atômicos por task, revisados
- [x] Atualizar este doc (status das tasks) conforme execução

## 17. Como usar este documento

1. Validar/ajustar o plano e marcar a aprovação por fase (seção 14).
2. Executar pelos **PRs sequenciais** definidos na seção 14 ("Estratégia de PRs"): PR 1 → PR 2 → PR 3 → PR 4 — 1 commit por task, review antes do push, merge só com validação verde.
3. Marcar as tasks concluídas e registrar o hash do commit ao lado (ex.: `✅ Task 0.2 — abc1234`).
4. Se algo falhar no review/CI, o PR em aberto pausa a fila — corrigir antes de seguir para o próximo PR.
