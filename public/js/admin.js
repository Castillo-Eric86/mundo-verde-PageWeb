/* Mundo Verde · Panel de gestión
   Seguridad: toda la autorización real ocurre en el servidor; este script
   solo mejora la experiencia y nunca inserta datos externos como HTML. */
(function () {
    "use strict";

    const MV = window.MV;
    const $ = MV.$;
    const $$ = MV.$$;

    // Títulos que se muestran en la barra superior según la sección activa.
    const VIEW_TITLES = {
        resumen: "Resumen",
        campanas: "Campañas",
        solicitudes: "Solicitudes",
        cuenta: "Mi cuenta",
    };

    // Estado local del panel: datos cargados de la API, filtros y edición en curso.
    const state = {
        user: null,
        campaigns: [],
        collaborations: [],
        filter: "todas",
        search: "",
        activeView: "resumen",
        editingId: null,
    };

    /* -------------------------------------------------------- Utilidades -- */

    /**
     * Manejo centralizado de errores de la API: si la sesión venció (401)
     * vuelve al inicio de sesión; para el resto muestra una notificación.
     */
    function handleApiError(error, fallbackMessage = "Ocurrió un error. Intentá nuevamente.") {
        if (error && error.status === 401) {
            window.location.replace("acceso.html");
            return;
        }
        MV.toast((error && error.message) || fallbackMessage, { type: "error" });
    }

    /** Cambia el texto de un elemento por selector (si existe). */
    function setText(selector, value) {
        const element = $(selector);
        if (element) element.textContent = value;
    }

    /* --------------------------------------------------------- Navegación -- */

    /** Cierra el menú lateral en pantallas chicas y oculta el fondo oscuro. */
    function closeSidebar() {
        const sidebar = $("#adminSidebar");
        const backdrop = $("#adminBackdrop");
        const menuBtn = $("#adminMenuBtn");
        if (sidebar) sidebar.classList.remove("is-open");
        if (backdrop) backdrop.hidden = true;
        if (menuBtn) menuBtn.setAttribute("aria-expanded", "false");
    }

    /**
     * Cambia la sección visible del panel (resumen, campañas, solicitudes o cuenta):
     * actualiza botones, paneles, título de la barra y lleva el foco al encabezado.
     */
    function showView(view) {
        if (!VIEW_TITLES[view]) view = "resumen";
        state.activeView = view;

        $$("[data-view]").forEach((button) => {
            const active = button.dataset.view === view;
            button.classList.toggle("is-active", active);
            if (active) button.setAttribute("aria-current", "page");
            else button.removeAttribute("aria-current");
        });

        $$("[data-view-panel]").forEach((panel) => {
            panel.hidden = panel.dataset.viewPanel !== view;
        });

        setText("#topbarTitle", VIEW_TITLES[view]);
        closeSidebar();

        const heading = document.querySelector(`#view-${view} h1`);
        if (heading) {
            heading.setAttribute("tabindex", "-1");
            heading.focus({ preventScroll: true });
            heading.addEventListener("blur", () => heading.removeAttribute("tabindex"), { once: true });
        }
        window.scrollTo({ top: 0, behavior: "auto" });
    }

    /** Conecta la navegación lateral, los accesos rápidos y el menú móvil. */
    function bindNavigation() {
        $$("[data-view]").forEach((button) => {
            button.addEventListener("click", () => showView(button.dataset.view));
        });

        $$("[data-goto]").forEach((button) => {
            button.addEventListener("click", () => {
                showView(button.dataset.goto);
                if (button.dataset.focus) {
                    const input = document.getElementById(button.dataset.focus);
                    if (input) input.focus({ preventScroll: false });
                }
            });
        });

        const menuBtn = $("#adminMenuBtn");
        const backdrop = $("#adminBackdrop");
        const sidebar = $("#adminSidebar");

        if (menuBtn && sidebar) {
            menuBtn.addEventListener("click", () => {
                const open = !sidebar.classList.contains("is-open");
                sidebar.classList.toggle("is-open", open);
                if (backdrop) backdrop.hidden = !open;
                menuBtn.setAttribute("aria-expanded", String(open));
            });
        }

        if (backdrop) backdrop.addEventListener("click", closeSidebar);

        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape" && sidebar && sidebar.classList.contains("is-open")) {
                closeSidebar();
                if (menuBtn) menuBtn.focus();
            }
        });
    }

    /* ------------------------------------------------------------- Sesión -- */

    /**
     * Consulta la sesión actual en el servidor. Si no hay sesión válida
     * redirige al acceso; si la hay, guarda el usuario y el token CSRF.
     */
    async function loadSession() {
        const data = await MV.api("/api/session");
        if (!data.authenticated) {
            window.location.replace("acceso.html");
            return false;
        }
        state.user = data.user;
        MV.csrfToken = data.csrfToken;
        renderUser();
        return true;
    }

    /** Completa el sidebar y la sección «Mi cuenta» con los datos del usuario logueado. */
    function renderUser() {
        const user = state.user;
        if (!user) return;
        const displayName = user.displayName || user.username;
        const firstName = displayName.split(/\s+/)[0];

        setText("#userDisplayName", displayName);
        setText("#userUsername", `@${user.username}`);
        setText("#accountUsername", user.username);
        setText("#accountDisplayName", displayName);
        setText("#greeting", `Hola, ${firstName}`);

        const avatar = $("#userAvatar");
        if (avatar) avatar.textContent = MV.initials(displayName);

        const dateElement = $("#todayDate");
        if (dateElement) {
            const today = new Intl.DateTimeFormat("es-AR", {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
            }).format(new Date());
            dateElement.textContent = today.charAt(0).toUpperCase() + today.slice(1);
        }
    }

    /** Cierra la sesión en el servidor (con CSRF) y vuelve al sitio público si salió bien. */
    function bindLogout() {
        const button = $("#logoutBtn");
        if (!button) return;
        button.addEventListener("click", async () => {
            MV.setLoading(button, true, "Cerrando…");
            let loggedOut = false;
            try {
                await MV.api("/api/auth/logout", { method: "POST" });
                loggedOut = true;
            } catch (error) {
                if (error.status === 401) loggedOut = true;
                else handleApiError(error);
            }
            if (loggedOut) {
                window.location.href = "index.html";
            } else {
                MV.setLoading(button, false);
            }
        });
    }

    /* ---------------------------------------------------------- Métricas -- */

    /** Actualiza las tarjetas de métricas, contadores de navegación y últimas solicitudes. */
    function renderMetrics() {
        const total = state.collaborations.length;
        const fresh = state.collaborations.filter((item) => item.status === "nueva").length;
        const donations = state.collaborations.filter((item) => item.type === "dinero").length;

        setText("#metricCampaigns", String(state.campaigns.length));
        setText("#metricNew", String(fresh));
        setText("#metricTotal", String(total));
        setText("#metricDonations", String(donations));
        setText("#countCampaigns", String(state.campaigns.length));

        const navNew = $("#countNew");
        if (navNew) {
            navNew.textContent = String(fresh);
            navNew.hidden = fresh === 0;
        }

        renderRecent();
    }

    /** Muestra hasta cuatro solicitudes recientes en la tarjeta del resumen. */
    function renderRecent() {
        const container = $("#recentCollaborations");
        if (!container) return;
        container.textContent = "";

        if (state.collaborations.length === 0) {
            container.appendChild(emptyState("Sin solicitudes por ahora", "Cuando alguien complete el formulario de colaboración, aparecerá acá."));
            return;
        }

        state.collaborations.slice(0, 4).forEach((item) => {
            const node = $("#tpl-recent").content.firstElementChild.cloneNode(true);
            // Atajo para completar un campo [data-field] de la plantilla como texto.
            const set = (field, value) => {
                const element = node.querySelector(`[data-field="${field}"]`);
                if (element) element.textContent = value;
            };
            set("initials", MV.initials(item.name));
            set("name", item.name);
            set("type", MV.typeLabels[item.type] || item.type);
            set("detail", MV.describeDetails(item.type, item.details));
            set("reference", item.reference);
            set("date", MV.formatDate(item.createdAt));
            const status = node.querySelector('[data-field="status"]');
            if (status) {
                status.textContent = MV.statusLabels[item.status] || item.status;
                status.classList.add(`status-${item.status}`);
            }
            container.appendChild(node);
        });
    }

    /** Clona la plantilla de estado vacío y le coloca título y mensaje como texto. */
    function emptyState(title, text, template = "#tpl-empty") {
        const node = $(template).content.firstElementChild.cloneNode(true);
        const titleElement = node.querySelector('[data-field="title"]');
        const textElement = node.querySelector('[data-field="text"]');
        if (titleElement) titleElement.textContent = title;
        if (textElement) textElement.textContent = text;
        return node;
    }

    /* --------------------------------------------------------- Campañas -- */

    /** Carga las campañas públicas desde la API y refresca lista y métricas. */
    async function loadCampaigns() {
        const data = await MV.api("/api/campaigns");
        state.campaigns = data.campaigns;
        renderCampaigns();
        renderMetrics();
    }

    /** Dibuja la lista de campañas con botones para editar o eliminar cada una. */
    function renderCampaigns() {
        const list = $("#campaignList");
        if (!list) return;
        list.textContent = "";
        setText("#campaignListCount", String(state.campaigns.length));

        if (state.campaigns.length === 0) {
            list.appendChild(emptyState("Todavía no hay campañas", "Agregá la primera campaña o actividad desde el formulario."));
            return;
        }

        state.campaigns.forEach((campaign, index) => {
            const node = $("#tpl-campaign").content.firstElementChild.cloneNode(true);
            // Atajo para completar un campo [data-field] de la plantilla como texto.
            const set = (field, value) => {
                const element = node.querySelector(`[data-field="${field}"]`);
                if (element) element.textContent = value;
            };
            set("title", campaign.title);
            set("description", campaign.description);
            set("index", `#${index + 1}`);
            set("updated", MV.formatDateTime(campaign.updatedAt));
            node.dataset.id = campaign.id;
            node.classList.toggle("is-editing", state.editingId === campaign.id);

            node.querySelector('[data-action="edit"]').addEventListener("click", () => startEdit(campaign));
            node.querySelector('[data-action="delete"]').addEventListener("click", () => deleteCampaign(campaign));
            list.appendChild(node);
        });
    }

    /** Carga una campaña en el formulario para modificarla (modo edición). */
    function startEdit(campaign) {
        state.editingId = campaign.id;
        $("#campaignId").value = campaign.id;
        $("#campaignTitle").value = campaign.title;
        $("#campaignDescription").value = campaign.description;
        updateCampaignCounters();
        setText("#campaignFormTitle", "Modificar campaña");
        $("#campaignSubmitBtn .btn-label").textContent = "Guardar cambios";
        $("#cancelEditBtn").hidden = false;
        MV.clearFieldErrors($("#campaignForm"));
        MV.showFormAlert($("#campaignFormError"), "");
        renderCampaigns();
        $("#campaignTitle").focus();
        $("#campaignForm").scrollIntoView({ behavior: "smooth", block: "start" });
    }

    /** Vuelve el formulario de campañas a modo alta (vacío y sin edición activa). */
    function resetCampaignForm() {
        state.editingId = null;
        const form = $("#campaignForm");
        form.reset();
        $("#campaignId").value = "";
        setText("#campaignFormTitle", "Alta de campaña o actividad");
        $("#campaignSubmitBtn .btn-label").textContent = "Agregar campaña";
        $("#cancelEditBtn").hidden = true;
        MV.clearFieldErrors(form);
        MV.showFormAlert($("#campaignFormError"), "");
        updateCampaignCounters();
        renderCampaigns();
    }

    /** Actualiza los contadores de caracteres del título y la descripción. */
    function updateCampaignCounters() {
        setText("#campaignTitleCount", String($("#campaignTitle").value.length));
        setText("#campaignDescriptionCount", String($("#campaignDescription").value.length));
    }

    /** Pide confirmación, elimina la campaña en el servidor y recarga la lista. */
    async function deleteCampaign(campaign) {
        const confirmed = await confirmAction({
            title: "Eliminar campaña",
            message: `«${campaign.title}» se va a quitar de la página de inicio. Esta acción no se puede deshacer.`,
            acceptLabel: "Eliminar",
        });
        if (!confirmed) return;

        try {
            await MV.api(`/api/admin/campaigns/${campaign.id}`, { method: "DELETE" });
            MV.toast("Campaña eliminada.");
            if (state.editingId === campaign.id) resetCampaignForm();
            await loadCampaigns();
        } catch (error) {
            handleApiError(error);
        }
    }

    /**
     * Conecta el formulario de campañas: validación local, alta (POST) o
     * modificación (PUT) según haya edición activa, y muestra errores del servidor.
     */
    function bindCampaignForm() {
        const form = $("#campaignForm");
        if (!form) return;

        const button = $("#campaignSubmitBtn");
        $("#campaignTitle").addEventListener("input", updateCampaignCounters);
        $("#campaignDescription").addEventListener("input", updateCampaignCounters);
        $("#cancelEditBtn").addEventListener("click", resetCampaignForm);

        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (button.disabled) return;
            MV.clearFieldErrors(form);
            MV.showFormAlert($("#campaignFormError"), "");

            const payload = {
                title: $("#campaignTitle").value,
                description: $("#campaignDescription").value,
            };

            const localErrors = {};
            if (payload.title.trim().length < 3) localErrors.title = "El nombre debe tener al menos 3 caracteres.";
            if (payload.description.trim().length < 10) localErrors.description = "La descripción debe tener al menos 10 caracteres.";
            if (Object.keys(localErrors).length > 0) {
                MV.showFieldErrors(form, localErrors);
                return;
            }

            const editing = Boolean(state.editingId);
            MV.setLoading(button, true, editing ? "Guardando…" : "Agregando…");

            try {
                if (editing) {
                    await MV.api(`/api/admin/campaigns/${state.editingId}`, { method: "PUT", body: payload });
                    MV.toast("Campaña actualizada.");
                } else {
                    await MV.api("/api/admin/campaigns", { method: "POST", body: payload });
                    MV.toast("Campaña publicada en la página de inicio.");
                }
                // Se restaura el botón antes de resetear el formulario para que conserve
                // la etiqueta de alta («Agregar campaña») y no la de edición anterior.
                MV.setLoading(button, false);
                resetCampaignForm();
                await loadCampaigns();
            } catch (error) {
                if (error.fields) {
                    MV.showFieldErrors(form, error.fields);
                } else if (error.status === 401) {
                    handleApiError(error);
                } else {
                    MV.showFormAlert($("#campaignFormError"), error.message);
                }
            } finally {
                MV.setLoading(button, false);
            }
        });
    }

    /* ------------------------------------------------------ Solicitudes -- */

    /** Carga las solicitudes privadas desde la API y refresca todas las vistas. */
    async function loadCollaborations() {
        const data = await MV.api("/api/admin/collaborations");
        state.collaborations = data.collaborations;
        renderCollaborationCounts();
        renderCollaborations();
        renderMetrics();
    }

    /** Actualiza los contadores de las pestañas de filtro (todas, nuevas, revisadas). */
    function renderCollaborationCounts() {
        const total = state.collaborations.length;
        const fresh = state.collaborations.filter((item) => item.status === "nueva").length;
        const reviewed = state.collaborations.filter((item) => item.status === "revisada").length;

        setText("#filterCountTodas", String(total));
        setText("#filterCountNuevas", String(fresh));
        setText("#filterCountRevisadas", String(reviewed));
    }

    /** Filtra las solicitudes por estado y por búsqueda de nombre, correo o referencia. */
    function visibleCollaborations() {
        const query = state.search.trim().toLowerCase();
        return state.collaborations.filter((item) => {
            if (state.filter !== "todas" && item.status !== state.filter) return false;
            if (!query) return true;
            const haystack = `${item.name} ${item.email} ${item.reference}`.toLowerCase();
            return haystack.includes(query);
        });
    }

    /** Dibuja la lista filtrada de solicitudes o un estado vacío adecuado. */
    function renderCollaborations() {
        const list = $("#collabList");
        if (!list) return;
        list.textContent = "";
        const items = visibleCollaborations();

        if (items.length === 0) {
            list.appendChild(
                emptyState(
                    state.collaborations.length === 0 ? "Todavía no hay solicitudes" : "No encontramos resultados",
                    state.collaborations.length === 0
                        ? "Las propuestas enviadas desde el formulario de colaboración aparecerán acá."
                        : "Probá con otro filtro o con otra palabra de búsqueda.",
                ),
            );
            return;
        }

        items.forEach((item) => list.appendChild(collaborationCard(item)));
    }

    /**
     * Arma el enlace mailto de una dirección. Codifica los caracteres que
     * podrían alterar la URL (como ?, #, & o espacios) y conserva la @.
     */
    function mailtoAddress(email) {
        return encodeURIComponent(String(email || "")).replace(/%40/g, "@");
    }

    /**
     * Clona la plantilla de solicitud y completa todos los campos con textContent.
     * También arma los enlaces mailto de respuesta y de contacto.
     */
    function collaborationCard(item) {
        const node = $("#tpl-collab").content.firstElementChild.cloneNode(true);
        // Atajo para completar un campo [data-field] de la plantilla como texto.
        const set = (field, value) => {
            const element = node.querySelector(`[data-field="${field}"]`);
            if (element) element.textContent = value;
        };

        set("initials", MV.initials(item.name));
        set("name", item.name);

        const email = node.querySelector('[data-field="email"]');
        if (email) {
            email.textContent = item.email;
            email.href = `mailto:${mailtoAddress(item.email)}`;
        }

        const typeBadge = node.querySelector('[data-field="type"]');
        if (typeBadge) {
            typeBadge.textContent = MV.typeLabels[item.type] || item.type;
            typeBadge.classList.add(`badge-${item.type}`);
        }

        const status = node.querySelector('[data-field="status"]');
        if (status) {
            status.textContent = MV.statusLabels[item.status] || item.status;
            status.classList.add(`status-${item.status}`);
        }

        set("detail", MV.describeDetails(item.type, item.details));
        set("reference", item.reference);
        set("date", MV.formatDateTime(item.createdAt));
        set("toggleLabel", item.status === "nueva" ? "Marcar como revisada" : "Marcar como nueva");

        const reply = node.querySelector('[data-action="reply"]');
        if (reply) {
            const subject = `Respuesta a tu propuesta ${item.reference} · Mundo Verde`;
            const body = [
                `Hola ${item.name}:`,
                "",
                `Gracias por comunicarte con Mundo Verde. Te escribimos por tu propuesta ${item.reference}` +
                    ` (${MV.typeLabels[item.type] || item.type}).`,
                "",
                "Saludos cordiales,",
                "Equipo de Mundo Verde",
            ].join("\n");
            reply.href = `mailto:${mailtoAddress(item.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
        }

        node.querySelector('[data-action="toggle"]').addEventListener("click", (event) => {
            toggleStatus(item, event.currentTarget);
        });

        node.querySelector('[data-action="delete"]').addEventListener("click", () => deleteCollaboration(item));

        return node;
    }

    /** Alterna una solicitud entre "nueva" y "revisada" mediante PATCH con CSRF. */
    async function toggleStatus(item, button) {
        const newStatus = item.status === "nueva" ? "revisada" : "nueva";
        if (button) button.disabled = true;
        try {
            await MV.api(`/api/admin/collaborations/${item.id}`, {
                method: "PATCH",
                body: { status: newStatus },
            });
            item.status = newStatus;
            MV.toast(newStatus === "revisada" ? "Solicitud marcada como revisada." : "Solicitud marcada como nueva.");
            renderCollaborationCounts();
            renderCollaborations();
            renderMetrics();
        } catch (error) {
            handleApiError(error);
            if (button) button.disabled = false;
        }
    }

    /** Pide confirmación, elimina la solicitud y actualiza listas y métricas. */
    async function deleteCollaboration(item) {
        const confirmed = await confirmAction({
            title: "Eliminar solicitud",
            message: `Se va a eliminar definitivamente la solicitud ${item.reference} de ${item.name}.`,
            acceptLabel: "Eliminar",
        });
        if (!confirmed) return;

        try {
            await MV.api(`/api/admin/collaborations/${item.id}`, { method: "DELETE" });
            state.collaborations = state.collaborations.filter((entry) => entry.id !== item.id);
            MV.toast("Solicitud eliminada.");
            renderCollaborationCounts();
            renderCollaborations();
            renderMetrics();
        } catch (error) {
            handleApiError(error);
        }
    }

    /** Botón «Actualizar»: vuelve a pedir las solicitudes y avisa con un toast. */
    function bindCollaborationRefresh() {
        const button = $("#refreshCollabsBtn");
        if (!button) return;
        button.addEventListener("click", async () => {
            MV.setLoading(button, true, "Actualizando…");
            try {
                await loadCollaborations();
                MV.toast("Solicitudes actualizadas.");
            } catch (error) {
                handleApiError(error);
            } finally {
                MV.setLoading(button, false);
            }
        });
    }

    /** Conecta los filtros de estado y la búsqueda con retraso (debounce). */
    function bindFilters() {
        $$("[data-filter]").forEach((button) => {
            button.addEventListener("click", () => {
                state.filter = button.dataset.filter;
                $$("[data-filter]").forEach((other) => {
                    const active = other === button;
                    other.classList.toggle("is-active", active);
                    other.setAttribute("aria-pressed", String(active));
                });
                renderCollaborations();
            });
        });

        const search = $("#collabSearch");
        if (search) {
            search.addEventListener(
                "input",
                MV.debounce(() => {
                    state.search = search.value;
                    renderCollaborations();
                }, 180),
            );
        }
    }

    /* ------------------------------------------------------ Mi cuenta -- */

    /**
     * Calcula una fuerza orientativa de 0 a 4 para la barra visual de contraseña.
     * La regla obligatoria real es la del servidor (10+ caracteres, letras y números).
     */
    function scorePassword(value) {
        if (!value) return 0;
        let score = 0;
        if (value.length >= 10) score += 1;
        if (value.length >= 14) score += 1;
        if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1;
        if (/\d/.test(value)) score += 1;
        if (/[^A-Za-z0-9]/.test(value)) score += 1;
        if (!/\p{L}/u.test(value) || !/\d/.test(value)) score = Math.min(score, 1);
        return Math.min(score, 4);
    }

    /** Formulario de cambio de contraseña: barra de fuerza, validación local y envío con CSRF. */
    function bindPasswordForm() {
        const form = $("#passwordForm");
        if (!form) return;

        const button = $("#passwordSubmitBtn");
        const strength = $("#passwordStrength");
        const strengthLabel = $("#passwordStrengthLabel");
        const labels = [
            "Mínimo 10 caracteres, combinando letras y números.",
            "Contraseña débil: probá con más caracteres.",
            "Contraseña aceptable: sumá mayúsculas, números o símbolos.",
            "Contraseña buena.",
            "Contraseña excelente.",
        ];

        const newPassword = $("#newPassword");
        newPassword.addEventListener("input", () => {
            const score = scorePassword(newPassword.value);
            if (strength) strength.dataset.strength = String(score);
            if (strengthLabel) strengthLabel.textContent = labels[score];
        });

        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (button.disabled) return;
            MV.clearFieldErrors(form);
            MV.showFormAlert($("#passwordFormError"), "");

            const currentPassword = $("#currentPassword").value;
            const newValue = newPassword.value;
            const confirmValue = $("#confirmPassword").value;

            const localErrors = {};
            if (!currentPassword) localErrors.currentPassword = "Ingresá tu contraseña actual.";
            if (!newValue) localErrors.newPassword = "Ingresá una contraseña nueva.";
            else if (newValue.length < 10) localErrors.newPassword = "La contraseña nueva debe tener al menos 10 caracteres.";
            else if (!/\p{L}/u.test(newValue) || !/\d/.test(newValue)) localErrors.newPassword = "La contraseña nueva debe combinar letras y números.";
            else if (newValue === currentPassword) localErrors.newPassword = "La contraseña nueva debe ser distinta de la actual.";
            if (confirmValue !== newValue) localErrors.confirmPassword = "Las contraseñas no coinciden.";

            if (Object.keys(localErrors).length > 0) {
                MV.showFieldErrors(form, localErrors);
                return;
            }

            MV.setLoading(button, true, "Guardando…");
            try {
                const data = await MV.api("/api/auth/change-password", {
                    method: "POST",
                    body: { currentPassword, newPassword: newValue },
                });
                MV.csrfToken = data.csrfToken;
                MV.toast(data.message || "Contraseña actualizada correctamente.");
                form.reset();
                if (strength) strength.dataset.strength = "0";
                if (strengthLabel) strengthLabel.textContent = labels[0];
            } catch (error) {
                if (error.fields) {
                    MV.showFieldErrors(form, error.fields);
                } else if (error.status === 401) {
                    handleApiError(error);
                } else {
                    MV.showFormAlert($("#passwordFormError"), error.message);
                }
            } finally {
                MV.setLoading(button, false);
            }
        });
    }

    /* ------------------------------------------------- Diálogo de confirmación -- */

    /**
     * Diálogo de confirmación reutilizable (para eliminar campañas o solicitudes).
     * Usa <dialog> nativo con Escape y clic en el fondo como cancelar; si el
     * navegador no soporta showModal, recurre a window.confirm.
     */
    function confirmAction({ title, message, acceptLabel = "Confirmar" }) {
        const dialog = $("#confirmDialog");
        if (!dialog || typeof dialog.showModal !== "function") {
            return Promise.resolve(window.confirm(message));
        }

        const titleElement = $("#confirmTitle");
        const messageElement = $("#confirmMessage");
        const accept = $("#confirmAccept");
        const cancel = $("#confirmCancel");

        titleElement.textContent = title;
        messageElement.textContent = message;
        accept.textContent = acceptLabel;

        return new Promise((resolve) => {
            // Cierra el diálogo, quita los listeners y resuelve la promesa una sola vez.
            const finish = (result) => {
                accept.removeEventListener("click", onAccept);
                cancel.removeEventListener("click", onCancel);
                dialog.removeEventListener("cancel", onCancelEvent);
                dialog.removeEventListener("click", onBackdrop);
                if (dialog.open) dialog.close();
                resolve(result);
            };
            // Handlers de aceptar, cancelar, Escape (cancel) y clic en el fondo.
            const onAccept = () => finish(true);
            const onCancel = () => finish(false);
            const onCancelEvent = (event) => {
                event.preventDefault();
                finish(false);
            };
            const onBackdrop = (event) => {
                if (event.target === dialog) finish(false);
            };

            accept.addEventListener("click", onAccept);
            cancel.addEventListener("click", onCancel);
            dialog.addEventListener("cancel", onCancelEvent);
            dialog.addEventListener("click", onBackdrop);
            dialog.showModal();
            accept.focus();
        });
    }

    /* --------------------------------------------------------------- Inicio -- */

    /** Inicio del panel: conecta eventos, verifica sesión y carga los datos iniciales. */
    async function init() {
        bindNavigation();
        bindLogout();
        bindCampaignForm();
        bindCollaborationRefresh();
        bindFilters();
        bindPasswordForm();
        updateCampaignCounters();

        try {
            const authenticated = await loadSession();
            if (!authenticated) return;
            $("#campaignSubmitBtn").disabled = false;
            $("#passwordSubmitBtn").disabled = false;
            await Promise.all([loadCampaigns(), loadCollaborations()]);
        } catch (error) {
            handleApiError(error, "No pudimos cargar el panel. Recargá la página.");
        }
    }

    // Arranque del panel al cargar el script (defer).
    init();
})();
