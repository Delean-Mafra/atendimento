// ==UserScript==
// @name         Ahgora Hub - Textos Rápidos e Macros (Zendesk)
// @namespace    http://tampermonkey.net/
// @version      1.3
// @description  Balão flutuante com textos rápidos (copiar/colar direto no ticket) e busca automática de macros no Zendesk.
// @author       Delean Mafra
// @match        https://*.zendesk.com/agent/*
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @icon         https://www.google.com/s2/favicons?sz=64&domain=zendesk.com
// @updateURL    https://raw.githubusercontent.com/Delean-Mafra/atendimento/refs/heads/main/ahgora_hub_textos_rapidos_e_macros_zendesk.user.js
// @downloadURL  https://raw.githubusercontent.com/Delean-Mafra/atendimento/refs/heads/main/ahgora_hub_textos_rapidos_e_macros_zendesk.user.js
// ==/UserScript==

(function () {
    'use strict';

    // Evita rodar em iframes internos ou na tela de /admin/
    if (window.top !== window.self || window.location.href.includes('/admin/')) {
        return;
    }

    // ============================================
    // 1. ARMAZENAMENTO E DADOS PADRÃO
    // ============================================
    const STORAGE_KEY_ITEMS = 'ahgora_hub_itens_v1';
    const STORAGE_KEY_CONFIG = 'ahgora_hub_config_v1';

    const ITENS_INICIAIS = [
        {
            id: 'seed-1',
            tipo: 'resposta',
            titulo: 'Saudação Inicial',
            texto: '{saudacao}, {primeiro_nome}! Como posso ajudar?',
            favorito: true
        },
        {
            id: 'seed-2',
            tipo: 'resposta',
            titulo: 'Solicitar Código da Empresa',
            texto: 'Poderia me informar o código da empresa (ex: a123456), por gentileza?',
            favorito: false
        },
        {
            id: 'seed-3',
            tipo: 'macro',
            titulo: 'Fechamento Padrão + Pesquisa',
            texto: 'Padrão +',
            favorito: true
        }
    ];

    function carregarItens() {
        try {
            const salvo = GM_getValue(STORAGE_KEY_ITEMS, null);
            if (!salvo) {
                GM_setValue(STORAGE_KEY_ITEMS, JSON.stringify(ITENS_INICIAIS));
                return [...ITENS_INICIAIS];
            }
            const parsed = JSON.parse(salvo);
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return [...ITENS_INICIAIS];
        }
    }

    function salvarItens(lista) {
        GM_setValue(STORAGE_KEY_ITEMS, JSON.stringify(lista));
    }

    function carregarConfig() {
        try {
            const salvo = GM_getValue(STORAGE_KEY_CONFIG, null);
            const padrao = { right: 22, bottom: 82, fixarPainel: false, abaAtiva: 'resposta' };
            return salvo ? { ...padrao, ...JSON.parse(salvo) } : padrao;
        } catch (e) {
            return { right: 22, bottom: 82, fixarPainel: false, abaAtiva: 'resposta' };
        }
    }

    function salvarConfig(cfg) {
        GM_setValue(STORAGE_KEY_CONFIG, JSON.stringify(cfg));
    }

    let itens = carregarItens();
    let config = carregarConfig();
    let painelAberto = false;
    let editandoId = null;
    let ultimoElementoFocado = null;

    // ============================================
    // 2. UTILITÁRIOS E VARIÁVEIS DINÂMICAS DO TICKET
    // ============================================
    function esperar(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function elementoVisivel(el) {
        if (!el) return false;
        if (el.closest('.workspace.is-cached')) return false;
        if (el.getClientRects().length === 0) return false;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    }

    function obterSaudacao() {
        const hora = new Date().getHours();
        if (hora >= 5 && hora < 12) return 'Bom dia';
        if (hora >= 12 && hora < 18) return 'Boa tarde';
        return 'Boa noite';
    }

    function formatarPrimeiroNome(nomeCompleto) {
        if (!nomeCompleto) return '';
        const limpo = nomeCompleto.trim().split(/\s+/)[0];
        if (!limpo) return '';
        return limpo.charAt(0).toUpperCase() + limpo.slice(1).toLowerCase();
    }

    function obterDadosTicketAtivo() {
        const navs = document.querySelectorAll('.pane.left.allow-overflow nav, nav[aria-label="Localização da página do ticket"]');
        let navVisivel = null;

        for (const nav of navs) {
            if (elementoVisivel(nav)) {
                navVisivel = nav;
                break;
            }
        }

        let nomeCompleto = '';
        let numeroTicket = '';

        if (navVisivel) {
            const userEl = navVisivel.querySelector('[data-test-id="tabs-nav-item-users"]');
            if (userEl) nomeCompleto = userEl.textContent.trim();

            const ticketEl = navVisivel.querySelector('[data-test-id="tabs-section-nav-item-ticket"]');
            if (ticketEl) {
                const match = ticketEl.textContent.match(/#\s*(\d+)/);
                if (match) numeroTicket = match[1];
            }
        }

        return {
            saudacao: obterSaudacao(),
            nomeCompleto,
            primeiroNome: formatarPrimeiroNome(nomeCompleto),
            ticket: numeroTicket
        };
    }

    function processarVariaveis(texto) {
        if (!texto) return '';
        const dados = obterDadosTicketAtivo();

        let resultado = texto
            .replace(/\{saudacao\}/gi, dados.saudacao)
            .replace(/\{ticket\}/gi, dados.ticket);

        if (dados.primeiroNome) {
            resultado = resultado.replace(/\{primeiro_nome\}/gi, dados.primeiroNome);
        } else {
            resultado = resultado.replace(/,\s*\{primeiro_nome\}/gi, '').replace(/\{primeiro_nome\}/gi, '');
        }

        if (dados.nomeCompleto) {
            resultado = resultado.replace(/\{nome_completo\}/gi, dados.nomeCompleto);
        } else {
            resultado = resultado.replace(/,\s*\{nome_completo\}/gi, '').replace(/\{nome_completo\}/gi, '');
        }

        return resultado;
    }

    async function copiarParaClipboard(texto) {
        if (!texto) return false;
        if (navigator.clipboard && window.isSecureContext) {
            try {
                await navigator.clipboard.writeText(texto);
                return true;
            } catch (e) {}
        }

        const focoAnterior = document.activeElement;
        const sel = document.getSelection();
        const rangesSalvos = [];
        if (sel) {
            for (let i = 0; i < sel.rangeCount; i++) {
                rangesSalvos.push(sel.getRangeAt(i).cloneRange());
            }
        }

        try {
            const ta = document.createElement('textarea');
            ta.value = texto;
            ta.setAttribute('readonly', '');
            ta.style.cssText = 'position:fixed;opacity:0;left:-9999px;top:0;';
            document.body.appendChild(ta);
            ta.focus({ preventScroll: true });
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();

            if (sel) {
                sel.removeAllRanges();
                rangesSalvos.forEach(r => sel.addRange(r));
            }
            if (focoAnterior && focoAnterior !== document.body && typeof focoAnterior.focus === 'function') {
                try { focoAnterior.focus({ preventScroll: true }); } catch (err) {}
            }
            return ok;
        } catch (e) {
            return false;
        }
    }

    function dispararCliqueSeguro(el) {
        if (!el) return;
        const opts = { bubbles: true, cancelable: true, button: 0 };
        el.dispatchEvent(new MouseEvent('mousedown', opts));
        el.dispatchEvent(new MouseEvent('mouseup', opts));
        el.click();
    }

    function definirValorInputReact(input, valor) {
        const proto = Object.getPrototypeOf(input);
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
            || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

        if (setter) {
            setter.call(input, valor);
        } else {
            input.value = valor;
        }

        // Força o React a detectar mudança de valor mesmo se o campo já estiver preenchido
        const tracker = input._valueTracker;
        if (tracker) {
            tracker.setValue(valor === '' ? '__reset__' : '');
        }

        try {
            input.dispatchEvent(new InputEvent('input', {
                bubbles: true,
                cancelable: true,
                inputType: 'insertText',
                data: valor
            }));
        } catch (e) {
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    // ============================================
    // 3. INTEGRAÇÃO ZENDESK: CAIXA DE MENSAGEM E MACROS
    // ============================================
    function encontrarEditorMensagemVisivel() {
        const seletores = [
            '[data-test-id="omnicomposer-rich-text-ckeditor"]',
            '[data-test-id="omnichannel-composer"] .ck-editor__editable[contenteditable="true"]',
            '[data-test-id*="composer"] .ck-editor__editable[contenteditable="true"]',
            '.ck.ck-content.ck-editor__editable[contenteditable="true"]',
            '.zendesk-editor--rich-text-comment[contenteditable="true"]',
            'textarea[data-test-id*="composer"]'
        ];

        for (const sel of seletores) {
            const candidatos = document.querySelectorAll(sel);
            for (const el of candidatos) {
                if (elementoVisivel(el)) return el;
            }
        }
        return null;
    }

    function salvarFocoExterno() {
        const ativo = document.activeElement;
        if (!ativo || ativo === host || ativo === document.body || ativo === document.documentElement) {
            return;
        }
        if (!host.contains(ativo)) {
            ultimoElementoFocado = ativo;
        }
    }

    function restaurarFocoExterno(usarFallbackEditor = false) {
        if (ultimoElementoFocado && ultimoElementoFocado.isConnected && elementoVisivel(ultimoElementoFocado)) {
            try {
                ultimoElementoFocado.focus({ preventScroll: true });
                return;
            } catch (e) {}
        }
        if (usarFallbackEditor) {
            const editor = encontrarEditorMensagemVisivel();
            if (editor) {
                try { editor.focus({ preventScroll: true }); } catch (e) {}
            }
        }
    }

    async function colarNaCaixaDeMensagem(textoOriginal) {
        const textoFinal = processarVariaveis(textoOriginal);

        if (!config.fixarPainel) {
            alternarPainel(false, false);
        }

        await esperar(30);

        const editor = encontrarEditorMensagemVisivel();
        if (!editor) {
            await copiarParaClipboard(textoFinal);
            mostrarToast('⚠️ Caixa de mensagem não encontrada. Texto copiado!', 'warning');
            return;
        }

        editor.focus({ preventScroll: true });
        ultimoElementoFocado = editor;
        await esperar(25);

        // Caso seja textarea comum
        if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
            const inicio = editor.selectionStart ?? editor.value.length;
            const fim = editor.selectionEnd ?? editor.value.length;
            const novoValor = editor.value.slice(0, inicio) + textoFinal + editor.value.slice(fim);
            definirValorInputReact(editor, novoValor);
            mostrarToast('📥 Texto inserido no ticket!', 'success');
            return;
        }

        // Posiciona o cursor no final caso o foco não estivesse dentro do editor
        const sel = document.getSelection();
        if (sel && (!sel.anchorNode || !editor.contains(sel.anchorNode))) {
            const range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
            sel.removeAllRanges();
            sel.addRange(range);
        }

        // Dispara evento nativo de Paste (compatível com CKEditor 5 do Zendesk)
        try {
            const dt = new DataTransfer();
            dt.setData('text/plain', textoFinal);

            const pasteEvent = new ClipboardEvent('paste', {
                bubbles: true,
                cancelable: true,
                clipboardData: dt
            });

            const naoInterceptado = editor.dispatchEvent(pasteEvent);
            if (naoInterceptado) {
                document.execCommand('insertText', false, textoFinal);
            }
            mostrarToast('📥 Texto inserido no ticket!', 'success');
        } catch (erro) {
            document.execCommand('insertText', false, textoFinal);
            mostrarToast('📥 Texto inserido no ticket!', 'success');
        }
    }

    function encontrarCampoMacroVisivel() {
        const campos = document.querySelectorAll('[data-test-id="ticket-footer-macro-menu-autocomplete-input"]');
        for (const campo of campos) {
            if (elementoVisivel(campo)) return campo;
        }
        return null;
    }

    async function aplicarMacroNoZendesk(textoMacro) {
        if (!config.fixarPainel) {
            alternarPainel(false, false);
        }

        // Aguarda finalizar o evento de clique atual no painel flutuante
        await esperar(40);

        const fauxInput = encontrarCampoMacroVisivel();
        if (!fauxInput) {
            await copiarParaClipboard(textoMacro);
            mostrarToast('⚠️ Campo "Aplicar macro" não visível. Texto copiado!', 'warning');
            return;
        }

        const inputMacro = fauxInput.querySelector('input[role="combobox"], input[data-garden-id="dropdowns.input"], input');

        // 1. Simula o clique para abrir a lista suspensa caso esteja fechada
        if (fauxInput.getAttribute('aria-expanded') !== 'true') {
            dispararCliqueSeguro(fauxInput);
            await esperar(100);
        }

        // Fallback caso o clique no container não tenha expandido
        if (fauxInput.getAttribute('aria-expanded') !== 'true') {
            const innerSelect = fauxInput.querySelector('[data-garden-id="dropdowns.select"]');
            dispararCliqueSeguro(innerSelect || inputMacro || fauxInput);
            await esperar(100);
        }

        if (!inputMacro) {
            mostrarToast('❌ Campo de pesquisa da macro não encontrado.', 'error');
            return;
        }

        // 2. Foca no input de pesquisa e garante abertura pelo teclado se necessário
        inputMacro.focus();

        if (fauxInput.getAttribute('aria-expanded') !== 'true') {
            inputMacro.dispatchEvent(new KeyboardEvent('keydown', {
                key: 'ArrowDown',
                code: 'ArrowDown',
                keyCode: 40,
                which: 40,
                bubbles: true,
                cancelable: true
            }));
            await esperar(80);
        }

        // 3. Cola o texto diretamente no campo de pesquisa da macro
        definirValorInputReact(inputMacro, textoMacro);
        try {
            inputMacro.setSelectionRange(textoMacro.length, textoMacro.length);
        } catch (e) {}

        // Garantia extra caso o Zendesk redefina o input ao terminar de abrir a lista
        await esperar(120);
        if (inputMacro.value !== textoMacro) {
            inputMacro.focus();
            definirValorInputReact(inputMacro, textoMacro);
            try {
                inputMacro.setSelectionRange(textoMacro.length, textoMacro.length);
            } catch (e) {}
        }
    }

    // ============================================
    // 4. INTERFACE FLUTUANTE (SHADOW DOM ISOLADO)
    // ============================================
    const host = document.createElement('div');
    host.id = 'ahgora-hub-zendesk-host';
    host.style.cssText = 'position: fixed; z-index: 2147483640; top: 0; left: 0; width: 0; height: 0; pointer-events: none;';
    document.body.appendChild(host);

    const shadow = host.attachShadow({ mode: 'open' });

    // Registra continuamente o último campo focado no Zendesk para devolver o foco ao usar Win+V / Copiar / Fechar
    document.addEventListener('focusin', (e) => {
        if (e.target && e.target !== host && !host.contains(e.target)) {
            ultimoElementoFocado = e.target;
        }
    }, true);

    function ehCampoDigitacaoShadow(alvo) {
        if (!alvo || !alvo.tagName) return false;
        const tag = alvo.tagName.toUpperCase();
        return tag === 'INPUT' || tag === 'TEXTAREA' || alvo.isContentEditable;
    }

    // Isola apenas a digitação comum nos inputs do painel sem bloquear Win+V (Meta / Ctrl+V) nem atalhos do sistema
    ['keydown', 'keyup', 'keypress'].forEach(evtName => {
        shadow.addEventListener(evtName, (e) => {
            if (evtName === 'keydown' && e.key === 'Escape' && painelAberto) {
                e.stopPropagation();
                alternarPainel(false, true);
                return;
            }

            // Permite fechar/alternar com Alt + Q mesmo com foco dentro do painel
            if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.code === 'KeyQ' || (typeof e.key === 'string' && e.key.toLowerCase() === 'q'))) {
                return;
            }

            // Nunca intercepta tecla Windows (Win+V) nem atalhos de colar/copiar/selecionar/desfazer
            if (e.metaKey || e.key === 'Meta' || e.key === 'OS') {
                return;
            }
            if (e.ctrlKey && !e.altKey) {
                const k = typeof e.key === 'string' ? e.key.toLowerCase() : '';
                if (['v', 'c', 'x', 'a', 'z', 'y', 'insert'].includes(k) || e.key === 'Control') {
                    return;
                }
            }
            if (e.shiftKey && e.key === 'Insert') {
                return;
            }

            // Só bloqueia propagação para o Zendesk se o usuário estiver digitando em input/textarea do painel
            const alvoReal = (e.composedPath && e.composedPath()[0]) || e.target;
            if (ehCampoDigitacaoShadow(alvoReal)) {
                e.stopPropagation();
            }
        });
    });

    const styleEl = document.createElement('style');
    styleEl.textContent = `
        * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; }

        .toast {
            position: fixed;
            top: 16px;
            left: 50%;
            transform: translateX(-50%) translateY(-20px);
            padding: 8px 16px;
            border-radius: 20px;
            color: #fff;
            font-size: 12.5px;
            font-weight: 600;
            box-shadow: 0 4px 14px rgba(0,0,0,0.28);
            pointer-events: none;
            opacity: 0;
            transition: opacity 0.2s ease, transform 0.2s ease;
            z-index: 2147483647;
            white-space: nowrap;
        }
        .toast.visivel { opacity: 1; transform: translateX(-50%) translateY(0); }
        .toast.success { background: #10b981; }
        .toast.warning { background: #f59e0b; color: #111; }
        .toast.error   { background: #ef4444; }
        .toast.info    { background: #2563eb; }

        .fab {
            position: fixed;
            pointer-events: auto;
            width: 48px;
            height: 48px;
            border-radius: 50%;
            background: linear-gradient(135deg, #2563eb, #4f46e5);
            color: #fff;
            border: 2px solid rgba(255,255,255,0.2);
            box-shadow: 0 6px 18px rgba(37, 99, 235, 0.45);
            cursor: grab;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 21px;
            user-select: none;
            transition: transform 0.15s ease, box-shadow 0.15s ease;
        }
        .fab:hover {
            transform: scale(1.06);
            box-shadow: 0 8px 22px rgba(37, 99, 235, 0.6);
        }
        .fab:active { cursor: grabbing; }

        .painel {
            position: fixed;
            pointer-events: auto;
            width: 390px;
            max-width: calc(100vw - 24px);
            max-height: min(560px, calc(100vh - 24px));
            background: #161b22;
            color: #e6edf3;
            border: 1px solid #30363d;
            border-radius: 12px;
            box-shadow: 0 16px 40px rgba(0,0,0,0.55);
            display: none;
            flex-direction: column;
            overflow: hidden;
        }
        .painel.aberto { display: flex; }

        .header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 12px 14px;
            background: #0d1117;
            border-bottom: 1px solid #30363d;
            flex-shrink: 0;
        }
        .header-titulo {
            font-size: 13.5px;
            font-weight: 700;
            display: flex;
            align-items: center;
            gap: 7px;
            color: #f0f6fc;
        }
        .header-acoes {
            display: flex;
            align-items: center;
            gap: 6px;
        }
        .icon-btn {
            background: #21262d;
            color: #c9d1d9;
            border: 1px solid #30363d;
            border-radius: 6px;
            padding: 5px 8px;
            font-size: 12px;
            cursor: pointer;
            transition: all 0.15s;
            display: inline-flex;
            align-items: center;
            gap: 4px;
        }
        .icon-btn:hover { background: #30363d; color: #fff; }
        .icon-btn.ativo {
            background: rgba(56, 139, 253, 0.2);
            border-color: #388bfd;
            color: #58a6ff;
        }
        .btn-novo {
            background: #238636;
            border-color: rgba(240,246,252,0.1);
            color: #fff;
            font-weight: 600;
        }
        .btn-novo:hover { background: #2ea043; }

        #conteudo-principal {
            display: flex;
            flex-direction: column;
            flex: 1 1 auto;
            min-height: 0;
            overflow: hidden;
        }
        #conteudo-principal.oculto {
            display: none;
        }

        .abas {
            display: grid;
            grid-template-columns: 1fr 1fr 1fr;
            background: #0d1117;
            border-bottom: 1px solid #30363d;
            padding: 0 8px;
            flex-shrink: 0;
        }
        .aba {
            background: transparent;
            border: none;
            border-bottom: 2px solid transparent;
            color: #8b949e;
            padding: 9px 6px;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.15s;
        }
        .aba:hover { color: #e6edf3; }
        .aba.ativa {
            color: #58a6ff;
            border-bottom-color: #58a6ff;
        }

        .busca-box {
            padding: 10px 12px;
            border-bottom: 1px solid #21262d;
            position: relative;
            flex-shrink: 0;
        }
        .busca-input {
            width: 100%;
            background: #0d1117;
            border: 1px solid #30363d;
            border-radius: 7px;
            padding: 7px 28px 7px 10px;
            color: #e6edf3;
            font-size: 12.5px;
            outline: none;
        }
        .busca-input:focus { border-color: #58a6ff; }
        .busca-limpar {
            position: absolute;
            right: 20px;
            top: 50%;
            transform: translateY(-50%);
            background: none;
            border: none;
            color: #8b949e;
            cursor: pointer;
            font-size: 13px;
            display: none;
        }

        .lista {
            padding: 10px 12px;
            overflow-y: auto;
            display: flex;
            flex-direction: column;
            gap: 10px;
            flex: 1 1 auto;
            min-height: 0;
            max-height: 390px;
            scrollbar-width: thin;
            scrollbar-color: #30363d transparent;
        }
        .lista::-webkit-scrollbar { width: 6px; }
        .lista::-webkit-scrollbar-thumb { background: #30363d; border-radius: 3px; }

        .vazio {
            text-align: center;
            color: #8b949e;
            padding: 28px 12px;
            font-size: 12.5px;
            line-height: 1.5;
        }

        .card {
            background: #21262d;
            border: 1px solid #30363d;
            border-radius: 8px;
            overflow: hidden;
            transition: border-color 0.15s;
            flex: 0 0 auto;
        }
        .card:hover { border-color: #484f58; }

        .card-topo {
            background: #292e36;
            padding: 7px 10px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            border-bottom: 1px solid #30363d;
            flex-shrink: 0;
        }
        .card-titulo-wrap {
            display: flex;
            align-items: center;
            gap: 6px;
            min-width: 0;
            flex: 1;
        }
        .badge {
            font-size: 10px;
            padding: 2px 6px;
            border-radius: 4px;
            font-weight: 700;
            text-transform: uppercase;
            flex-shrink: 0;
        }
        .badge.resposta { background: rgba(56, 139, 253, 0.2); color: #79c0ff; }
        .badge.macro    { background: rgba(210, 153, 34, 0.22); color: #e3b341; }

        .card-titulo {
            font-size: 12.5px;
            font-weight: 700;
            color: #f0f6fc;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .card-controles {
            display: flex;
            align-items: center;
            gap: 3px;
            flex-shrink: 0;
        }
        .mini-btn {
            background: transparent;
            border: none;
            color: #8b949e;
            cursor: pointer;
            padding: 3px 5px;
            border-radius: 4px;
            font-size: 12px;
        }
        .mini-btn:hover { background: #30363d; color: #fff; }
        .mini-btn.fav-ativo { color: #facc15; }

        .card-texto {
            margin: 8px 10px 4px;
            font-size: 12px;
            color: #c9d1d9;
            white-space: pre-wrap;
            word-break: break-word;
            max-height: 52px;
            overflow: hidden;
            line-height: 1.4;
        }

        .card-acoes {
            padding: 6px 10px 8px;
            display: flex;
            gap: 6px;
            flex-shrink: 0;
        }
        .acao-btn {
            flex: 1;
            padding: 6px 10px;
            border-radius: 6px;
            border: 1px solid #30363d;
            font-size: 11.5px;
            font-weight: 600;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 5px;
            transition: all 0.15s;
        }
        .acao-primaria-resposta {
            background: #1f6feb;
            border-color: #1f6feb;
            color: #fff;
        }
        .acao-primaria-resposta:hover { background: #388bfd; }

        .acao-primaria-macro {
            background: #9e6a03;
            border-color: #bb8009;
            color: #fff;
        }
        .acao-primaria-macro:hover { background: #bb8009; }

        .acao-secundaria {
            flex: 0 0 auto;
            background: #161b22;
            color: #c9d1d9;
        }
        .acao-secundaria:hover { background: #30363d; color: #fff; }

        .form-view {
            padding: 14px;
            display: none;
            flex-direction: column;
            gap: 10px;
            flex: 1 1 auto;
            min-height: 0;
            overflow-y: auto;
        }
        .form-view.aberto { display: flex; }

        .campo-label {
            font-size: 11.5px;
            font-weight: 600;
            color: #8b949e;
            margin-bottom: 4px;
            display: block;
        }
        .tipo-seletor {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 6px;
        }
        .tipo-opcao {
            padding: 8px;
            border-radius: 6px;
            border: 1px solid #30363d;
            background: #0d1117;
            color: #8b949e;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            text-align: center;
        }
        .tipo-opcao.selecionado {
            background: rgba(56, 139, 253, 0.16);
            border-color: #58a6ff;
            color: #fff;
        }
        .form-input, .form-textarea {
            width: 100%;
            background: #0d1117;
            border: 1px solid #30363d;
            border-radius: 6px;
            padding: 8px 10px;
            color: #e6edf3;
            font-size: 12.5px;
            outline: none;
        }
        .form-input:focus, .form-textarea:focus { border-color: #58a6ff; }
        .form-textarea {
            min-height: 110px;
            resize: vertical;
            line-height: 1.4;
        }
        .chips-variaveis {
            display: flex;
            flex-wrap: wrap;
            gap: 5px;
            margin-top: 4px;
        }
        .chip {
            background: #21262d;
            border: 1px solid #30363d;
            color: #79c0ff;
            font-size: 11px;
            padding: 3px 7px;
            border-radius: 4px;
            cursor: pointer;
        }
        .chip:hover { background: #30363d; }
        .dica-form {
            font-size: 11px;
            color: #8b949e;
            line-height: 1.35;
        }
        .form-botoes {
            display: flex;
            justify-content: flex-end;
            gap: 8px;
            margin-top: 4px;
        }

        .rodape {
            padding: 8px 12px;
            background: #0d1117;
            border-top: 1px solid #30363d;
            display: flex;
            justify-content: space-between;
            align-items: center;
            font-size: 11px;
            color: #8b949e;
            flex-shrink: 0;
        }
        .rodape-links { display: flex; gap: 8px; }
        .link-btn {
            background: none;
            border: none;
            color: #58a6ff;
            cursor: pointer;
            font-size: 11px;
            padding: 0;
        }
        .link-btn:hover { text-decoration: underline; }
    `;
    shadow.appendChild(styleEl);

    const toastEl = document.createElement('div');
    toastEl.className = 'toast';
    shadow.appendChild(toastEl);

    const fab = document.createElement('button');
    fab.className = 'fab';
    fab.title = 'Ahgora Hub - Textos e Macros (Alt + Q)';
    fab.textContent = '⚡';
    shadow.appendChild(fab);

    const painel = document.createElement('div');
    painel.className = 'painel';
    painel.innerHTML = `
        <div class="header">
            <div class="header-titulo">⚡ Textos & Macros</div>
            <div class="header-acoes">
                <button class="icon-btn btn-novo" id="btn-abrir-form" title="Cadastrar novo texto ou macro">+ Novo</button>
                <button class="icon-btn" id="btn-fixar" title="Manter painel aberto após clicar">📌</button>
                <button class="icon-btn" id="btn-fechar" title="Fechar (Esc)">✕</button>
            </div>
        </div>

        <div id="conteudo-principal">
            <div class="abas">
                <button class="aba" data-aba="resposta">💬 Respostas</button>
                <button class="aba" data-aba="macro">⚡ Macros</button>
                <button class="aba" data-aba="todos">📋 Todos</button>
            </div>
            <div class="busca-box">
                <input type="text" class="busca-input" id="input-busca" placeholder="🔍 Pesquisar por título ou texto...">
                <button class="busca-limpar" id="btn-limpar-busca" title="Limpar">✕</button>
            </div>
            <div class="lista" id="lista-itens"></div>
        </div>

        <div class="form-view" id="form-cadastro">
            <div>
                <span class="campo-label">Tipo de Atalho</span>
                <div class="tipo-seletor">
                    <button type="button" class="tipo-opcao selecionado" data-tipo="resposta">💬 Texto de Resposta</button>
                    <button type="button" class="tipo-opcao" data-tipo="macro">⚡ Pesquisa de Macro</button>
                </div>
            </div>
            <div>
                <label class="campo-label">Título para identificação</label>
                <input type="text" class="form-input" id="form-titulo" placeholder="Ex: Saudação Bom Dia / Fechamento Padrão" maxlength="80">
            </div>
            <div>
                <label class="campo-label" id="label-texto-form">Texto da Mensagem</label>
                <textarea class="form-textarea" id="form-texto" placeholder="Digite o texto que será colado ou copiado..."></textarea>
                <div id="area-variaveis">
                    <div class="dica-form" style="margin-top:4px;">Variáveis automáticas (clique para inserir):</div>
                    <div class="chips-variaveis">
                        <button type="button" class="chip" data-var="{saudacao}">+ {saudacao}</button>
                        <button type="button" class="chip" data-var="{primeiro_nome}">+ {primeiro_nome}</button>
                        <button type="button" class="chip" data-var="{nome_completo}">+ {nome_completo}</button>
                        <button type="button" class="chip" data-var="{ticket}">+ {ticket}</button>
                    </div>
                </div>
                <div id="dica-macro" class="dica-form" style="display:none; margin-top:6px;">
                    💡 Digite o nome ou trecho da macro exatamente como você pesquisa no campo <b>Aplicar macro</b> (ex: <i>Padrão +</i>).
                </div>
            </div>
            <div class="form-botoes">
                <button type="button" class="icon-btn" id="btn-cancelar-form">Cancelar</button>
                <button type="button" class="icon-btn btn-novo" id="btn-salvar-form">💾 Salvar</button>
            </div>
        </div>

        <div class="rodape">
            <span>Atalho: <b>Alt + Q</b></span>
            <div class="rodape-links">
                <button class="link-btn" id="btn-exportar" title="Baixar backup dos seus textos">Exportar</button>
                <span>•</span>
                <button class="link-btn" id="btn-importar" title="Carregar arquivo de backup">Importar</button>
                <input type="file" id="input-arquivo-importar" accept=".json" style="display:none;">
            </div>
        </div>
    `;
    shadow.appendChild(painel);

    // Impede que cliques em botões do painel roubem o foco do editor do Zendesk (mantendo o cursor ativo para o Win+V)
    painel.addEventListener('mousedown', (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('button') : null;
        if (btn && btn.id !== 'btn-importar' && btn.id !== 'btn-exportar') {
            e.preventDefault();
        }
    });

    // ============================================
    // 5. LÓGICA DO PAINEL E POSICIONAMENTO
    // ============================================
    let toastTimer = null;
    function mostrarToast(msg, tipo = 'success') {
        clearTimeout(toastTimer);
        toastEl.textContent = msg;
        toastEl.className = `toast ${tipo} visivel`;
        toastTimer = setTimeout(() => {
            toastEl.classList.remove('visivel');
        }, 1600);
    }

    function aplicarPosicaoFab() {
        const maxRight = Math.max(10, window.innerWidth - 58);
        const maxBottom = Math.max(10, window.innerHeight - 58);
        config.right = Math.min(Math.max(10, config.right), maxRight);
        config.bottom = Math.min(Math.max(10, config.bottom), maxBottom);

        fab.style.right = `${config.right}px`;
        fab.style.bottom = `${config.bottom}px`;

        if (painelAberto) posicionarPainel();
    }

    function posicionarPainel() {
        const fabRect = fab.getBoundingClientRect();
        const larguraPainel = painel.offsetWidth || Math.min(390, window.innerWidth - 24);
        const alturaMedida = painel.offsetHeight || Math.min(560, window.innerHeight - 24);
        const alturaPainel = Math.min(alturaMedida, window.innerHeight - 24);

        let left = fabRect.right - larguraPainel;
        if (left < 12) left = fabRect.left;
        if (left + larguraPainel > window.innerWidth - 12) {
            left = window.innerWidth - larguraPainel - 12;
        }

        let top = fabRect.top - alturaPainel - 10;
        if (top < 12) {
            top = Math.min(fabRect.bottom + 10, window.innerHeight - alturaPainel - 12);
        }

        painel.style.left = `${Math.max(12, left)}px`;
        painel.style.top = `${Math.max(12, top)}px`;
    }

    let arrastando = false;
    let moveuDuranteClique = false;
    let startX = 0, startY = 0, startRight = 0, startBottom = 0;

    fab.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        salvarFocoExterno();
        arrastando = true;
        moveuDuranteClique = false;
        startX = e.clientX;
        startY = e.clientY;
        startRight = config.right;
        startBottom = config.bottom;
        e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
        if (!arrastando) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
            moveuDuranteClique = true;
        }
        if (moveuDuranteClique) {
            config.right = startRight - dx;
            config.bottom = startBottom - dy;
            aplicarPosicaoFab();
        }
    });

    window.addEventListener('mouseup', () => {
        if (!arrastando) return;
        arrastando = false;
        if (moveuDuranteClique) {
            salvarConfig(config);
        } else {
            alternarPainel(undefined, true);
        }
    });

    window.addEventListener('resize', aplicarPosicaoFab);

    const btnFixar = shadow.getElementById('btn-fixar');
    const btnFechar = shadow.getElementById('btn-fechar');
    const btnAbrirForm = shadow.getElementById('btn-abrir-form');
    const conteudoPrincipal = shadow.getElementById('conteudo-principal');
    const formCadastro = shadow.getElementById('form-cadastro');
    const inputBusca = shadow.getElementById('input-busca');
    const btnLimparBusca = shadow.getElementById('btn-limpar-busca');
    const listaEl = shadow.getElementById('lista-itens');
    const formTitulo = shadow.getElementById('form-titulo');
    const formTexto = shadow.getElementById('form-texto');
    const labelTextoForm = shadow.getElementById('label-texto-form');
    const areaVariaveis = shadow.getElementById('area-variaveis');
    const dicaMacro = shadow.getElementById('dica-macro');

    let tipoFormAtual = 'resposta';

    function atualizarEstadoBotaoFixar() {
        btnFixar.classList.toggle('ativo', !!config.fixarPainel);
        btnFixar.title = config.fixarPainel
            ? 'Painel fixado (permanece aberto ao usar)'
            : 'Fixar painel aberto';
    }

    function alternarPainel(forcarEstado, devolverFocoAoFechar = true) {
        const novoEstado = typeof forcarEstado === 'boolean' ? forcarEstado : !painelAberto;
        if (novoEstado && !painelAberto) {
            salvarFocoExterno();
        }

        painelAberto = novoEstado;
        painel.classList.toggle('aberto', painelAberto);

        if (painelAberto) {
            fecharFormulario();
            renderizarAbas();
            renderizarLista();
            posicionarPainel();
            setTimeout(() => inputBusca.focus({ preventScroll: true }), 30);
        } else if (devolverFocoAoFechar) {
            restaurarFocoExterno(false);
        }
    }

    document.addEventListener('mousedown', (e) => {
        if (!painelAberto || config.fixarPainel) return;
        if (e.target === host || host.contains(e.target) || (e.composedPath && e.composedPath().includes(host))) return;
        alternarPainel(false, false);
    });

    document.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        if (e.getModifierState && e.getModifierState('AltGraph')) return;

        if (e.altKey && (e.code === 'KeyQ' || (typeof e.key === 'string' && e.key.toLowerCase() === 'q'))) {
            e.preventDefault();
            alternarPainel(undefined, true);
        }
    });

    btnFixar.addEventListener('click', () => {
        config.fixarPainel = !config.fixarPainel;
        salvarConfig(config);
        atualizarEstadoBotaoFixar();
    });

    btnFechar.addEventListener('click', () => alternarPainel(false, true));

    // ============================================
    // 6. RENDERIZAÇÃO DE ABAS, BUSCA E CARDS
    // ============================================
    function renderizarAbas() {
        const qtdRespostas = itens.filter(i => i.tipo === 'resposta').length;
        const qtdMacros = itens.filter(i => i.tipo === 'macro').length;

        shadow.querySelectorAll('.aba').forEach(btn => {
            const aba = btn.dataset.aba;
            btn.classList.toggle('ativa', aba === config.abaAtiva);
            if (aba === 'resposta') btn.textContent = `💬 Respostas (${qtdRespostas})`;
            if (aba === 'macro') btn.textContent = `⚡ Macros (${qtdMacros})`;
            if (aba === 'todos') btn.textContent = `📋 Todos (${itens.length})`;
        });
    }

    shadow.querySelectorAll('.aba').forEach(btn => {
        btn.addEventListener('click', () => {
            config.abaAtiva = btn.dataset.aba;
            salvarConfig(config);
            renderizarAbas();
            renderizarLista();
        });
    });

    inputBusca.addEventListener('input', () => {
        btnLimparBusca.style.display = inputBusca.value ? 'block' : 'none';
        renderizarLista();
    });

    btnLimparBusca.addEventListener('click', () => {
        inputBusca.value = '';
        btnLimparBusca.style.display = 'none';
        renderizarLista();
        inputBusca.focus({ preventScroll: true });
    });

    function renderizarLista() {
        listaEl.innerHTML = '';
        const termo = inputBusca.value.trim().toLowerCase();

        const filtrados = itens
            .filter(item => {
                if (config.abaAtiva !== 'todos' && item.tipo !== config.abaAtiva) return false;
                if (!termo) return true;
                return (
                    item.titulo.toLowerCase().includes(termo) ||
                    item.texto.toLowerCase().includes(termo)
                );
            })
            .sort((a, b) => Number(!!b.favorito) - Number(!!a.favorito));

        if (filtrados.length === 0) {
            const divVazio = document.createElement('div');
            divVazio.className = 'vazio';
            divVazio.textContent = termo
                ? 'Nenhum item encontrado para essa pesquisa.'
                : 'Nenhum item cadastrado nesta aba. Clique em "+ Novo" acima para criar!';
            listaEl.appendChild(divVazio);
            if (painelAberto) posicionarPainel();
            return;
        }

        filtrados.forEach(item => {
            const card = document.createElement('div');
            card.className = 'card';

            const topo = document.createElement('div');
            topo.className = 'card-topo';

            const tituloWrap = document.createElement('div');
            tituloWrap.className = 'card-titulo-wrap';

            const badge = document.createElement('span');
            badge.className = `badge ${item.tipo}`;
            badge.textContent = item.tipo === 'macro' ? 'Macro' : 'Texto';

            const titulo = document.createElement('span');
            titulo.className = 'card-titulo';
            titulo.textContent = item.titulo;
            titulo.title = item.titulo;

            tituloWrap.appendChild(badge);
            tituloWrap.appendChild(titulo);

            const controles = document.createElement('div');
            controles.className = 'card-controles';

            const btnFav = document.createElement('button');
            btnFav.className = `mini-btn ${item.favorito ? 'fav-ativo' : ''}`;
            btnFav.textContent = item.favorito ? '★' : '☆';
            btnFav.title = 'Fixar no topo';
            btnFav.addEventListener('click', () => {
                item.favorito = !item.favorito;
                salvarItens(itens);
                renderizarLista();
            });

            const btnEdit = document.createElement('button');
            btnEdit.className = 'mini-btn';
            btnEdit.textContent = '✏️';
            btnEdit.title = 'Editar';
            btnEdit.addEventListener('click', () => abrirFormulario(item));

            const btnDel = document.createElement('button');
            btnDel.className = 'mini-btn';
            btnDel.textContent = '🗑️';
            btnDel.title = 'Excluir';
            btnDel.addEventListener('click', () => {
                itens = itens.filter(i => i.id !== item.id);
                salvarItens(itens);
                renderizarAbas();
                renderizarLista();
                mostrarToast('🗑️ Item removido!', 'info');
            });

            controles.appendChild(btnFav);
            controles.appendChild(btnEdit);
            controles.appendChild(btnDel);

            topo.appendChild(tituloWrap);
            topo.appendChild(controles);

            const corpoTexto = document.createElement('div');
            corpoTexto.className = 'card-texto';
            corpoTexto.textContent = item.texto;
            corpoTexto.title = item.texto;

            const acoes = document.createElement('div');
            acoes.className = 'card-acoes';

            if (item.tipo === 'macro') {
                const btnAplicarMacro = document.createElement('button');
                btnAplicarMacro.className = 'acao-btn acao-primaria-macro';
                btnAplicarMacro.textContent = '⚡ Aplicar Macro';
                btnAplicarMacro.title = 'Abre a lista de macros do Zendesk e cola este texto automaticamente';
                btnAplicarMacro.addEventListener('click', () => aplicarMacroNoZendesk(item.texto));

                const btnCopiar = document.createElement('button');
                btnCopiar.className = 'acao-btn acao-secundaria';
                btnCopiar.textContent = '📋 Copiar';
                btnCopiar.addEventListener('click', async () => {
                    await copiarParaClipboard(item.texto);
                    mostrarToast('📋 Copiado!', 'success');
                    restaurarFocoExterno(true);
                });

                acoes.appendChild(btnAplicarMacro);
                acoes.appendChild(btnCopiar);
            } else {
                const btnColar = document.createElement('button');
                btnColar.className = 'acao-btn acao-primaria-resposta';
                btnColar.textContent = '📥 Colar no Ticket';
                btnColar.title = 'Insere o texto direto na caixa de mensagem do ticket atual';
                btnColar.addEventListener('click', () => colarNaCaixaDeMensagem(item.texto));

                const btnCopiar = document.createElement('button');
                btnCopiar.className = 'acao-btn acao-secundaria';
                btnCopiar.textContent = '📋 Copiar';
                btnCopiar.title = 'Copia o texto para a área de transferência';
                btnCopiar.addEventListener('click', async () => {
                    const textoProcessado = processarVariaveis(item.texto);
                    await copiarParaClipboard(textoProcessado);
                    mostrarToast('📋 Texto copiado!', 'success');
                    restaurarFocoExterno(true);
                });

                acoes.appendChild(btnColar);
                acoes.appendChild(btnCopiar);
            }

            card.appendChild(topo);
            card.appendChild(corpoTexto);
            card.appendChild(acoes);
            listaEl.appendChild(card);
        });

        if (painelAberto) posicionarPainel();
    }

    // ============================================
    // 7. CADASTRO, EDIÇÃO E BACKUP JSON
    // ============================================
    function atualizarTipoFormulario(novoTipo) {
        tipoFormAtual = novoTipo;
        shadow.querySelectorAll('.tipo-opcao').forEach(btn => {
            btn.classList.toggle('selecionado', btn.dataset.tipo === novoTipo);
        });

        if (novoTipo === 'macro') {
            labelTextoForm.textContent = 'Texto de Pesquisa da Macro';
            formTexto.placeholder = 'Ex: [Linhas Ahgora] Fechamento Padrão';
            areaVariaveis.style.display = 'none';
            dicaMacro.style.display = 'block';
        } else {
            labelTextoForm.textContent = 'Texto da Resposta';
            formTexto.placeholder = 'Digite a mensagem que deseja colar no ticket ou copiar...';
            areaVariaveis.style.display = 'block';
            dicaMacro.style.display = 'none';
        }
    }

    shadow.querySelectorAll('.tipo-opcao').forEach(btn => {
        btn.addEventListener('click', () => atualizarTipoFormulario(btn.dataset.tipo));
    });

    shadow.querySelectorAll('.chip').forEach(chip => {
        chip.addEventListener('click', () => {
            const tag = chip.dataset.var;
            const ini = formTexto.selectionStart ?? formTexto.value.length;
            const fim = formTexto.selectionEnd ?? formTexto.value.length;
            formTexto.value = formTexto.value.slice(0, ini) + tag + formTexto.value.slice(fim);
            formTexto.focus({ preventScroll: true });
            formTexto.setSelectionRange(ini + tag.length, ini + tag.length);
        });
    });

    function abrirFormulario(itemParaEditar = null) {
        editandoId = itemParaEditar ? itemParaEditar.id : null;
        const tipoInicial = itemParaEditar
            ? itemParaEditar.tipo
            : (config.abaAtiva === 'macro' ? 'macro' : 'resposta');

        atualizarTipoFormulario(tipoInicial);
        formTitulo.value = itemParaEditar ? itemParaEditar.titulo : '';
        formTexto.value = itemParaEditar ? itemParaEditar.texto : '';

        conteudoPrincipal.classList.add('oculto');
        formCadastro.classList.add('aberto');
        if (painelAberto) posicionarPainel();
        setTimeout(() => formTitulo.focus({ preventScroll: true }), 30);
    }

    function fecharFormulario() {
        editandoId = null;
        formCadastro.classList.remove('aberto');
        conteudoPrincipal.classList.remove('oculto');
        if (painelAberto) posicionarPainel();
    }

    btnAbrirForm.addEventListener('click', () => abrirFormulario(null));
    shadow.getElementById('btn-cancelar-form').addEventListener('click', fecharFormulario);

    shadow.getElementById('btn-salvar-form').addEventListener('click', () => {
        const titulo = formTitulo.value.trim();
        const texto = formTexto.value.trim();

        if (!titulo || !texto) {
            mostrarToast('⚠️ Preencha o título e o texto!', 'warning');
            return;
        }

        if (editandoId) {
            const idx = itens.findIndex(i => i.id === editandoId);
            if (idx !== -1) {
                itens[idx] = { ...itens[idx], tipo: tipoFormAtual, titulo, texto };
            }
            mostrarToast('✅ Item atualizado!', 'success');
        } else {
            itens.unshift({
                id: 'item-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
                tipo: tipoFormAtual,
                titulo,
                texto,
                favorito: false
            });
            config.abaAtiva = tipoFormAtual;
            salvarConfig(config);
            mostrarToast('✅ Cadastrado com sucesso!', 'success');
        }

        salvarItens(itens);
        fecharFormulario();
        renderizarAbas();
        renderizarLista();
    });

    shadow.getElementById('btn-exportar').addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(itens, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ahgora_textos_macros_${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        mostrarToast('📦 Backup exportado!', 'info');
    });

    const inputImportar = shadow.getElementById('input-arquivo-importar');
    shadow.getElementById('btn-importar').addEventListener('click', () => inputImportar.click());

    inputImportar.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const importados = JSON.parse(String(reader.result));
                if (!Array.isArray(importados)) throw new Error('Formato inválido');
                const validos = importados.filter(i => i && i.titulo && i.texto && (i.tipo === 'resposta' || i.tipo === 'macro'));
                itens = validos;
                salvarItens(itens);
                renderizarAbas();
                renderizarLista();
                mostrarToast(`✅ ${validos.length} itens importados!`, 'success');
            } catch (err) {
                mostrarToast('❌ Arquivo JSON inválido!', 'error');
            }
            inputImportar.value = '';
        };
        reader.readAsText(file);
    });

    atualizarEstadoBotaoFixar();
    aplicarPosicaoFab();
})();
