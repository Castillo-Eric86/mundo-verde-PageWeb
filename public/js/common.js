/* Mundo Verde · Utilidades compartidas del cliente
   Regla de seguridad: los datos que llegan del servidor se insertan siempre
   con textContent, nunca con innerHTML. */
(function () {
    "use strict";

    document.documentElement.classList.remove("no-js");

    // Espacio de nombres compartido por todos los scripts de la página.
    const MV = (window.MV = window.MV || {});

    // Token CSRF de la sesión actual (se completa al iniciar sesión o consultar /api/session).
    MV.csrfToken = null;

    // Atajos para consultar uno o varios elementos del documento.
    MV.$ = (selector, root = document) => root.querySelector(selector);
    MV.$$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

    /* ---------------------------------------------------------------- API -- */

    /**
     * Envoltorio de fetch para hablar con la API del servidor.
     * Envía JSON, adjunta el token CSRF en métodos que modifican datos, parsea
     * la respuesta y lanza un Error con `status`, `fields` y `retryAfter` si falla.
     */
    MV.api = async function api(path, { method = "GET", body, headers = {} } = {}) {
        const requestHeaders = { Accept: "application/json", ...headers };
        const request = { method, headers: requestHeaders, credentials: "same-origin" };

        if (body !== undefined) {
            requestHeaders["Content-Type"] = "application/json";
            request.body = JSON.stringify(body);
        }

        if (MV.csrfToken && !["GET", "HEAD"].includes(method.toUpperCase())) {
            requestHeaders["X-CSRF-Token"] = MV.csrfToken;
        }

        let response;
        try {
            response = await fetch(path, request);
        } catch {
            const offline = new Error("No pudimos conectarnos con el servidor. Revisá tu conexión e intentá nuevamente.");
            offline.offline = true;
            throw offline;
        }

        const contentType = response.headers.get("content-type") || "";
        let data = null;
        if (contentType.includes("application/json")) {
            try {
                data = await response.json();
            } catch {
                data = null;
            }
        }

        if (!response.ok) {
            const error = new Error((data && data.error) || "Ocurrió un error inesperado. Intentá nuevamente.");
            error.status = response.status;
            error.fields = data && data.fields ? data.fields : null;
            error.retryAfter = response.headers.get("retry-after");
            throw error;
        }

        return data;
    };

    /* ------------------------------------------------------------- Formas -- */

    /**
     * Pone un botón en estado de carga (deshabilitado, con aria-busy y texto
     * alternativo) y permite restaurarlo sin perder su etiqueta original.
     */
    MV.setLoading = function setLoading(button, loading, loadingLabel = "Enviando…") {
        if (!button) return;
        const label = button.querySelector(".btn-label");
        if (loading) {
            if (button.classList.contains("is-loading")) return;
            if (label) {
                button.dataset.originalLabel = label.textContent;
                label.textContent = loadingLabel;
            }
            button.classList.add("is-loading");
            button.setAttribute("aria-busy", "true");
            button.disabled = true;
        } else {
            if (label && button.dataset.originalLabel) {
                label.textContent = button.dataset.originalLabel;
                delete button.dataset.originalLabel;
            }
            button.classList.remove("is-loading");
            button.removeAttribute("aria-busy");
            button.disabled = false;
        }
    };

    /** Oculta los mensajes de error de un formulario y limpia aria-invalid de sus campos. */
    MV.clearFieldErrors = function clearFieldErrors(form) {
        if (!form) return;
        MV.$$("[data-error-for]", form).forEach((error) => {
            error.textContent = "";
            error.hidden = true;
        });
        MV.$$('[aria-invalid="true"]', form).forEach((input) => input.removeAttribute("aria-invalid"));
    };

    /**
     * Muestra los errores por campo que devuelve el servidor o la validación local,
     * marca los controles con aria-invalid (incluidos grupos de radios) y enfoca
     * el primer campo con problema.
     */
    MV.showFieldErrors = function showFieldErrors(form, fields = {}) {
        if (!form) return;
        MV.clearFieldErrors(form);
        let firstInvalid = null;

        Object.entries(fields).forEach(([name, message]) => {
            const error = form.querySelector(`[data-error-for="${name}"]`);
            if (error) {
                error.textContent = message;
                error.hidden = false;
            }
            const control = form.elements.namedItem(name);
            if (!control) return;
            if (typeof control.setAttribute === "function") {
                control.setAttribute("aria-invalid", "true");
                if (!firstInvalid) firstInvalid = control;
            } else if (control.length) {
                // Grupos de radios (RadioNodeList): se marcan todos y se enfoca el primero.
                Array.from(control).forEach((input) => {
                    if (typeof input.setAttribute === "function") input.setAttribute("aria-invalid", "true");
                });
                if (!firstInvalid) firstInvalid = control[0];
            }
        });

        if (firstInvalid) {
            try {
                firstInvalid.focus({ preventScroll: false });
            } catch {
                firstInvalid.focus();
            }
        }
    };

    /** Muestra u oculta una alerta general del formulario (éxito o error). */
    MV.showFormAlert = function showFormAlert(element, message, { success = false } = {}) {
        if (!element) return;
        element.textContent = message;
        element.classList.toggle("form-alert-success", success);
        element.hidden = !message;
    };

    /* -------------------------------------------------------------- Iconos -- */

    const SVG_NS = "http://www.w3.org/2000/svg";

    /** Crea un <svg> que referencia un icono del sprite local (ruta absoluta desde la raíz). */
    MV.icon = function icon(name, className = "icon") {
        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("class", className);
        svg.setAttribute("aria-hidden", "true");
        const use = document.createElementNS(SVG_NS, "use");
        use.setAttribute("href", `/icons/sprite.svg#icon-${name}`);
        svg.appendChild(use);
        return svg;
    };

    /* ------------------------------------------------------------ Formatos -- */

    // Formateadores reutilizables en español argentino.
    const dateFormatter = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "short", year: "numeric" });
    const dateTimeFormatter = new Intl.DateTimeFormat("es-AR", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
    const amountFormatter = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });

    /** Formatea una fecha ISO como "15 dic 2026"; devuelve "—" si es inválida. */
    MV.formatDate = function formatDate(iso) {
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) return "—";
        return dateFormatter.format(date);
    };

    /** Formatea fecha y hora en formato local; devuelve "—" si es inválida. */
    MV.formatDateTime = function formatDateTime(iso) {
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) return "—";
        return dateTimeFormatter.format(date);
    };

    /** Muestra un monto en pesos con separadores es-AR (por ejemplo $10.000). */
    MV.formatCurrency = function formatCurrency(amount) {
        if (amount === null || amount === undefined || amount === "") return "—";
        const value = Number(amount);
        if (!Number.isFinite(value)) return "—";
        return `$${amountFormatter.format(value)}`;
    };

    /** Obtiene hasta dos iniciales de un nombre para los avatares del panel. */
    MV.initials = function initials(name) {
        const parts = String(name || "")
            .trim()
            .split(/\s+/)
            .filter(Boolean);
        if (parts.length === 0) return "MV";
        const first = parts[0].charAt(0);
        const second = parts.length > 1 ? parts[parts.length - 1].charAt(0) : parts[0].charAt(1) || "";
        return (first + second).toUpperCase();
    };

    /** Retrasa la ejecución de una función hasta que pasen `wait` ms sin llamadas nuevas. */
    MV.debounce = function debounce(fn, wait = 200) {
        let timer = null;
        return function debounced(...args) {
            clearTimeout(timer);
            timer = setTimeout(() => fn.apply(this, args), wait);
        };
    };

    // Traducciones de códigos internos a etiquetas visibles en el panel.
    MV.typeLabels = { dinero: "Donación", trabajo: "Voluntariado", difusion: "Difusión" };
    MV.areaLabels = { educacion: "Educación", salud: "Salud", logistica: "Logística", comunicacion: "Comunicación" };
    MV.statusLabels = { nueva: "Nueva", revisada: "Revisada" };

    /** Resume los detalles de una solicitud según su tipo (monto, área/horas o canales). */
    MV.describeDetails = function describeDetails(type, details = {}) {
        if (type === "dinero") {
            const amount = MV.formatCurrency(details.amount);
            const frequency = details.frequency === "mensual" ? "Mensual" : "Por única vez";
            return `${amount} · ${frequency}`;
        }
        if (type === "trabajo") {
            const area = MV.areaLabels[details.area] || details.area || "Sin área";
            return `${area} · ${details.hoursPerWeek} h/semana`;
        }
        if (type === "difusion") {
            return String(details.channel || "");
        }
        return "";
    };

    /* ----------------------------------------------------------- Avisos -- */

    /**
     * Muestra una notificación flotante que se borra sola (o al hacer clic).
     * Usa role="alert" para errores y role="status" para el resto, por accesibilidad.
     */
    MV.toast = function toast(message, { type = "success", timeout = 4500 } = {}) {
        const region = document.getElementById("toastRegion");
        if (!region) return;

        const item = document.createElement("div");
        item.className = `toast${type === "error" ? " toast-error" : ""}`;
        item.setAttribute("role", type === "error" ? "alert" : "status");
        item.appendChild(MV.icon(type === "error" ? "circle-alert" : "circle-check"));

        const text = document.createElement("span");
        text.textContent = message;
        item.appendChild(text);
        region.appendChild(item);

        // Animación breve de salida antes de quitar la notificación del DOM.
        const remove = () => {
            item.classList.add("is-leaving");
            setTimeout(() => item.remove(), 260);
        };

        const timer = setTimeout(remove, timeout);
        item.addEventListener("click", () => {
            clearTimeout(timer);
            remove();
        });
    };

    /* ------------------------------------------------------- Navegación -- */

    /**
     * Encabezado y menú móvil: sombra al hacer scroll, apertura/cierre del menú
     * con clic, Escape, clic afuera y cambio a escritorio; mantiene aria-expanded al día.
     */
    function initHeader() {
        const header = document.getElementById("siteHeader");
        if (header) {
            // Agrega una sombra suave al encabezado cuando la página se desplaza.
            const onScroll = () => header.classList.toggle("is-scrolled", window.scrollY > 8);
            onScroll();
            window.addEventListener("scroll", onScroll, { passive: true });
        }

        const toggle = document.getElementById("navToggle");
        const nav = document.getElementById("primaryNav");
        if (!toggle || !nav) return;

        // Abre o cierra el menú móvil actualizando estado visual y accesible.
        const setOpen = (open) => {
            toggle.setAttribute("aria-expanded", String(open));
            toggle.setAttribute("aria-label", open ? "Cerrar menú de navegación" : "Abrir menú de navegación");
            nav.classList.toggle("is-open", open);
        };

        toggle.addEventListener("click", () => setOpen(toggle.getAttribute("aria-expanded") !== "true"));

        nav.addEventListener("click", (event) => {
            if (event.target.closest("a")) setOpen(false);
        });

        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
                setOpen(false);
                toggle.focus();
            }
        });

        document.addEventListener("click", (event) => {
            if (toggle.getAttribute("aria-expanded") !== "true") return;
            if (!nav.contains(event.target) && !toggle.contains(event.target)) setOpen(false);
        });

        const desktop = window.matchMedia("(min-width: 961px)");
        desktop.addEventListener("change", (event) => {
            if (event.matches) setOpen(false);
        });
    }

    /* ------------------------------------------------- Aparición al scroll -- */

    /**
     * Animación de aparición al hacer scroll con IntersectionObserver.
     * Si el usuario prefiere menos movimiento o el navegador no lo soporta,
     * muestra todo de inmediato.
     */
    function initReveal() {
        const elements = MV.$$("[data-reveal]");
        if (elements.length === 0) return;

        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (reduceMotion || !("IntersectionObserver" in window)) {
            elements.forEach((element) => element.classList.add("is-visible"));
            return;
        }

        document.documentElement.classList.add("js-reveal-ready");
        const observer = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        entry.target.classList.add("is-visible");
                        observer.unobserve(entry.target);
                    }
                });
            },
            { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
        );

        elements.forEach((element) => observer.observe(element));
    }

    /* ----------------------------------------------- Mostrar contraseñas -- */

    /** Conecta los botones "ojo" para mostrar u ocultar cada campo de contraseña. */
    function initPasswordToggles() {
        MV.$$("[data-toggle-password]").forEach((button) => {
            const input = document.getElementById(button.dataset.togglePassword);
            if (!input) return;
            button.addEventListener("click", () => {
                const show = input.type === "password";
                input.type = show ? "text" : "password";
                button.setAttribute("aria-pressed", String(show));
                button.setAttribute("aria-label", show ? "Ocultar contraseña" : "Mostrar contraseña");
                input.focus({ preventScroll: true });
            });
        });
    }

    /** Completa el año del pie de página con el año actual. */
    function initYear() {
        const year = document.getElementById("year");
        if (year) year.textContent = String(new Date().getFullYear());
    }

    // Inicialización de las utilidades comunes al cargar el script (defer).
    initHeader();
    initReveal();
    initPasswordToggles();
    initYear();
})();
