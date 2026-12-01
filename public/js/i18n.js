// Horizon 4: Lightweight Bilingual EN / FR UI Foundation (zero external dependencies)
(function initPtsI18n() {
    const DICT = {
        en: {
            nav_dashboard: 'Dashboard',
            nav_files: 'Files',
            nav_triage: 'Triage',
            nav_contracts: 'Contracts',
            nav_vendors: 'Vendors',
            nav_officers: 'Officers',
            nav_teamLeadership: 'PG-5 Leadership',
            nav_reports: 'Reports',
            nav_notifications: 'Notifications',
            nav_admin: 'Administration',
            btn_check_sla: 'Check SLAs Now'
        },
        fr: {
            nav_dashboard: 'Tableau de bord',
            nav_files: 'Dossiers',
            nav_triage: 'Triage',
            nav_contracts: 'Contrats',
            nav_vendors: 'Fournisseurs',
            nav_officers: 'Agents',
            nav_teamLeadership: 'Leadership PG-5',
            nav_reports: 'Rapports',
            nav_notifications: 'Alertes',
            nav_admin: 'Administration',
            btn_check_sla: 'Vérifier les SLA'
        }
    };

    function currentLang() {
        const saved = localStorage.getItem('pts_lang');
        return saved === 'fr' ? 'fr' : 'en';
    }

    function applyTranslations(lang) {
        const pack = DICT[lang] || DICT.en;
        document.documentElement.lang = lang;
        document.querySelectorAll('.nav-item[data-page]').forEach(item => {
            const key = `nav_${item.dataset.page}`;
            const label = item.querySelector('span');
            if (label && pack[key]) label.textContent = pack[key];
        });
        const slaSpan = document.querySelector('#btnCheckSLA span');
        if (slaSpan && pack.btn_check_sla) slaSpan.textContent = pack.btn_check_sla;
        const toggle = document.getElementById('btnLangToggle');
        if (toggle) toggle.textContent = lang === 'fr' ? 'EN' : 'FR';
    }

    function toggleLanguage() {
        const next = currentLang() === 'en' ? 'fr' : 'en';
        localStorage.setItem('pts_lang', next);
        applyTranslations(next);
    }

    window.ptsI18n = { currentLang, applyTranslations, toggleLanguage };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => applyTranslations(currentLang()));
    } else {
        applyTranslations(currentLang());
    }
})();
