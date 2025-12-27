// ==UserScript==
// @name         Slack Section Hider
// @namespace    http://tampermonkey.net/
// @version      2.2
// @description  Hide/show Slack sidebar sections with a floating control panel
// @author       You
// @match        https://app.slack.com/*
// @match        https://*.slack.com/*
// @grant        none
// @run-at       document-end
// ==/UserScript==

(function() {
    'use strict';

    const STORAGE_KEY = 'slack-section-hider-settings';
    const POSITION_KEY = 'slack-section-hider-position';

    function loadSettings() {
        try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; }
        catch { return {}; }
    }

    function saveSettings(s) { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); }

    function loadPosition() {
        try { return JSON.parse(localStorage.getItem(POSITION_KEY)) || { right: 10, top: 80 }; }
        catch { return { right: 10, top: 80 }; }
    }

    function savePosition(p) { localStorage.setItem(POSITION_KEY, JSON.stringify(p)); }

    const panelCSS = `
        #slack-hider-panel {
            position: fixed; z-index: 99999;
            background: rgba(20, 20, 20, 0.65);
            backdrop-filter: blur(8px); border-radius: 8px;
            padding: 0; min-width: 140px;
            box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            font-size: 11px; color: rgba(255, 255, 255, 0.85);
            user-select: none; border: 1px solid rgba(255, 255, 255, 0.08);
        }
        #slack-hider-panel:hover { background: rgba(20, 20, 20, 0.8); }
        #slack-hider-panel.minimized { min-width: auto; }
        #slack-hider-panel.minimized .panel-content { display: none; }
        .panel-header {
            padding: 5px 8px; background: rgba(255, 255, 255, 0.03);
            border-radius: 8px 8px 0 0; cursor: move;
            display: flex; justify-content: space-between; align-items: center;
            border-bottom: 1px solid rgba(255, 255, 255, 0.06);
        }
        .panel-title { font-weight: 600; font-size: 9px; text-transform: uppercase; letter-spacing: 0.5px; color: rgba(255, 255, 255, 0.5); }
        .panel-minimize { background: none; border: none; color: rgba(255, 255, 255, 0.4); cursor: pointer; padding: 0 4px; border-radius: 3px; font-size: 12px; line-height: 1; }
        .panel-minimize:hover { background: rgba(255, 255, 255, 0.1); color: #fff; }
        .panel-content { padding: 4px 0; max-height: 300px; overflow-y: auto; }
        .section-item { padding: 3px 8px; display: flex; align-items: center; gap: 6px; cursor: pointer; transition: background 0.1s; }
        .section-item:hover { background: rgba(255, 255, 255, 0.08); }
        .section-item input[type="checkbox"] {
            appearance: none; width: 12px; height: 12px;
            border: 1.5px solid rgba(255, 255, 255, 0.3); border-radius: 3px;
            cursor: pointer; position: relative; flex-shrink: 0;
        }
        .section-item input[type="checkbox"]:checked { background: rgba(74, 158, 255, 0.8); border-color: rgba(74, 158, 255, 0.8); }
        .section-item input[type="checkbox"]:checked::after {
            content: ''; position: absolute; left: 3px; top: 1px;
            width: 3px; height: 6px; border: solid white; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg);
        }
        .section-label { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; }
        .section-type { font-size: 8px; color: rgba(255, 255, 255, 0.3); }
        .panel-divider { height: 1px; background: rgba(255, 255, 255, 0.06); margin: 3px 0; }
        [data-qa="tab_rail_dms_button"].slack-hider-hidden { display: none !important; }
        .slack-hider-hidden { display: none !important; }
    `;

    let settings = loadSettings();

    // Hide sections using JavaScript (not CSS) to handle section + items
    function applyHiding() {
        // Handle DMs tab
        const dmsTab = document.querySelector('[data-qa="tab_rail_dms_button"]');
        if (dmsTab) {
            dmsTab.classList.toggle('slack-hider-hidden', settings['dms-tab'] === false);
        }

        // Handle sidebar sections - need to hide header AND all items until next section
        const listContainer = document.querySelector('.c-virtual_list__scroll_container[aria-label="Channels and direct messages"]');
        if (!listContainer) return;

        const items = Array.from(listContainer.children);
        let currentSectionHidden = false;
        let currentSectionName = null;

        items.forEach(item => {
            const ariaLevel = item.getAttribute('aria-level');
            const ariaLabel = item.getAttribute('aria-label');
            const id = item.id || '';

            // Section header (level 1 with sectionHeading ID)
            if (ariaLevel === '1' && id.startsWith('sectionHeading-')) {
                currentSectionName = ariaLabel;
                const settingKey = 'section-' + ariaLabel;
                currentSectionHidden = settings[settingKey] === false;
                item.classList.toggle('slack-hider-hidden', currentSectionHidden);
            }
            // Section description
            else if (id.endsWith('-description')) {
                item.classList.toggle('slack-hider-hidden', currentSectionHidden);
            }
            // Items within section (level 2)
            else if (ariaLevel === '2') {
                item.classList.toggle('slack-hider-hidden', currentSectionHidden);
            }
            // Other level 1 items (like Threads, Huddles) - don't hide
            else if (ariaLevel === '1') {
                currentSectionHidden = false;
                currentSectionName = null;
            }
        });
    }

    function findSections() {
        const sections = [];
        if (document.querySelector('[data-qa="tab_rail_dms_button"]')) {
            sections.push({ id: 'dms-tab', name: 'DMs Tab', type: 'nav' });
        }
        document.querySelectorAll('[id^="sectionHeading-"]:not([id$="-description"])').forEach(el => {
            const ariaLabel = el.getAttribute('aria-label');
            if (ariaLabel) sections.push({ id: 'section-' + ariaLabel, name: ariaLabel, type: '' });
        });
        return sections;
    }

    let listEl = null;

    function refreshSectionsList() {
        const sections = findSections();
        if (!listEl) return;

        const currentIds = new Set(sections.map(s => s.id));
        const existingIds = new Set(Array.from(listEl.querySelectorAll('input')).map(i => i.dataset.sectionId));

        if (currentIds.size === existingIds.size && [...currentIds].every(id => existingIds.has(id))) {
            return;
        }

        listEl.innerHTML = '';
        sections.forEach((section, i) => {
            const isVisible = settings[section.id] !== false;
            const item = document.createElement('label');
            item.className = 'section-item';
            item.innerHTML = `<input type="checkbox" ${isVisible ? 'checked' : ''} data-section-id="${section.id}"><span class="section-label">${section.name}</span>${section.type ? `<span class="section-type">${section.type}</span>` : ''}`;
            item.querySelector('input').addEventListener('change', (e) => {
                settings[e.target.dataset.sectionId] = e.target.checked;
                saveSettings(settings);
                applyHiding();
            });
            listEl.appendChild(item);
            if (i === 0 && sections.length > 1) {
                const divider = document.createElement('div');
                divider.className = 'panel-divider';
                listEl.appendChild(divider);
            }
        });
    }

    function createPanel() {
        const styleEl = document.createElement('style');
        styleEl.id = 'slack-hider-panel-styles';
        styleEl.textContent = panelCSS;
        document.head.appendChild(styleEl);

        const panel = document.createElement('div');
        panel.id = 'slack-hider-panel';
        const pos = loadPosition();
        panel.style.right = pos.right + 'px';
        panel.style.top = pos.top + 'px';

        panel.innerHTML = `<div class="panel-header"><span class="panel-title">Sections</span><button class="panel-minimize">_</button></div><div class="panel-content"><div class="sections-list"></div></div>`;

        document.body.appendChild(panel);
        listEl = panel.querySelector('.sections-list');

        // Draggable
        let isDragging = false, startX, startY, startRight, startTop;
        panel.querySelector('.panel-header').addEventListener('mousedown', (e) => {
            isDragging = true; startX = e.clientX; startY = e.clientY;
            startRight = parseInt(panel.style.right) || 10; startTop = parseInt(panel.style.top) || 80;
            e.preventDefault();
        });
        document.addEventListener('mousemove', (e) => {
            if (!isDragging) return;
            panel.style.right = Math.max(0, startRight + (startX - e.clientX)) + 'px';
            panel.style.top = Math.max(0, startTop + (e.clientY - startY)) + 'px';
        });
        document.addEventListener('mouseup', () => {
            if (isDragging) { isDragging = false; savePosition({ right: parseInt(panel.style.right), top: parseInt(panel.style.top) }); }
        });

        panel.querySelector('.panel-minimize').addEventListener('click', () => panel.classList.toggle('minimized'));

        return panel;
    }

    function init() {
        const checkReady = setInterval(() => {
            const sidebar = document.querySelector('[data-qa="channel-sidebar"]');
            if (sidebar) {
                clearInterval(checkReady);
                createPanel();
                refreshSectionsList();
                applyHiding();

                // Re-apply hiding on DOM changes
                const observer = new MutationObserver(() => {
                    clearTimeout(observer.timeout);
                    observer.timeout = setTimeout(() => {
                        refreshSectionsList();
                        applyHiding();
                    }, 100);
                });
                observer.observe(sidebar, { childList: true, subtree: true });
            }
        }, 500);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
