/* Mundo Verde · Formulario de colaboración */
(function () {
    "use strict";

    const MV = window.MV;
    const $ = MV.$;
    const $$ = MV.$$;

    const form = $("#colaborarForm");
    if (!form) return;

    const formPanel = $("#formPanel");
    const successPanel = $("#successPanel");
    const successReference = $("#successReference");
    const successSummary = $("#successSummary");
    const formAlert = $("#formError");
    const submitBtn = $("#submitBtn");

    const dineroSection = $("#dineroSection");
    const trabajoSection = $("#trabajoSection");
    const difusionSection = $("#difusionSection");
    const otroMontoField = $("#otroMontoField");

    const monto = $("#monto");
    const montoPersonalizado = $("#montoPersonalizado");
    const canal = $("#canal");
    const canalCount = $("#canalCount");

    // Validación liviana de correo en el cliente; el servidor hace la validación definitiva.
    const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

    /** Devuelve el tipo de colaboración elegido ("dinero", "trabajo", "difusion") o "". */
    function selectedType() {
        const checked = form.querySelector('input[name="type"]:checked');
        return checked ? checked.value : "";
    }

    /**
     * Oculta una sección de campos específicos y limpia sus valores, errores
     * y atributos para que no se envíen datos de un tipo que ya no está elegido.
     */
    function hideSection(section) {
        if (!section) return;
        section.hidden = true;
        $$("input, select, textarea", section).forEach((input) => {
            if (input.type === "checkbox" || input.type === "radio") {
                input.checked = false;
            } else {
                input.value = "";
            }
            input.removeAttribute("aria-invalid");
        });
        $$("[data-error-for]", section).forEach((error) => {
            error.textContent = "";
            error.hidden = true;
        });
        if (section === dineroSection) {
            if (otroMontoField) otroMontoField.hidden = true;
            if (montoPersonalizado) montoPersonalizado.removeAttribute("required");
        }
        if (section === difusionSection && canalCount) {
            canalCount.textContent = "0";
        }
    }

    /** Muestra solo la sección que corresponde al tipo de colaboración seleccionado. */
    function syncSections() {
        const type = selectedType();
        [dineroSection, trabajoSection, difusionSection].forEach((section) => {
            if (section) section.hidden = true;
        });
        if (otroMontoField) otroMontoField.hidden = true;

        if (type === "dinero" && dineroSection) {
            dineroSection.hidden = false;
        } else if (type === "trabajo" && trabajoSection) {
            trabajoSection.hidden = false;
        } else if (type === "difusion" && difusionSection) {
            difusionSection.hidden = false;
        }
    }

    $$('input[name="type"]').forEach((radio) => {
        radio.addEventListener("change", () => {
            // Al cambiar de tipo se limpian las secciones que dejan de estar visibles.
            [dineroSection, trabajoSection, difusionSection].forEach(hideSection);
            syncSections();
            MV.showFormAlert(formAlert, "");
        });
    });

    if (monto) {
        monto.addEventListener("change", () => {
            const isCustom = monto.value === "otro";
            if (otroMontoField) otroMontoField.hidden = !isCustom;
            if (montoPersonalizado) {
                if (isCustom) {
                    montoPersonalizado.setAttribute("required", "");
                    montoPersonalizado.focus({ preventScroll: true });
                } else {
                    montoPersonalizado.removeAttribute("required");
                    montoPersonalizado.value = "";
                }
            }
        });
    }

    if (canal && canalCount) {
        canal.addEventListener("input", () => {
            canalCount.textContent = String(canal.value.length);
        });
    }

    /**
     * Arma el cuerpo JSON que se envía a la API según el tipo elegido.
     * Incluye el campo trampa `website` (oculto para personas, visible para bots).
     */
    function collectPayload() {
        const type = selectedType();
        const payload = {
            name: form.elements.namedItem("name").value,
            email: form.elements.namedItem("email").value,
            type,
            website: form.elements.namedItem("website") ? form.elements.namedItem("website").value : "",
        };

        if (type === "dinero") {
            payload.amount = monto ? monto.value : "";
            payload.frequency = form.elements.namedItem("frequency").value;
            if (payload.amount === "otro" && montoPersonalizado && montoPersonalizado.value !== "") {
                payload.customAmount = Number(montoPersonalizado.value);
            }
        } else if (type === "trabajo") {
            payload.area = form.elements.namedItem("area").value;
            const hours = form.elements.namedItem("hoursPerWeek").value;
            payload.hoursPerWeek = hours === "" ? null : Number(hours);
        } else if (type === "difusion") {
            payload.channel = canal ? canal.value : "";
        }

        return payload;
    }

    /**
     * Validación previa en el navegador para dar respuesta inmediata.
     * El servidor vuelve a validar todo con las mismas reglas (o más estrictas).
     */
    function validateLocally(payload) {
        const fields = {};

        if (!payload.name.trim()) fields.name = "Ingresá tu nombre completo.";
        else if (payload.name.trim().length < 2) fields.name = "El nombre es demasiado corto.";

        if (!payload.email.trim()) fields.email = "Ingresá tu correo electrónico.";
        else if (!EMAIL_PATTERN.test(payload.email.trim())) fields.email = "Ingresá un correo electrónico válido.";

        if (!payload.type) fields.type = "Seleccioná cómo querés colaborar.";

        if (payload.type === "dinero") {
            if (!payload.amount) fields.amount = "Seleccioná un monto para donar.";
            if (!payload.frequency) fields.frequency = "Seleccioná la frecuencia de la donación.";
            if (payload.amount === "otro") {
                const custom = Number(montoPersonalizado ? montoPersonalizado.value : "");
                if (!Number.isInteger(custom) || custom < 100 || custom > 10000000) {
                    fields.customAmount = "Ingresá un monto entero entre $100 y $10.000.000.";
                }
            }
        } else if (payload.type === "trabajo") {
            if (!payload.area) fields.area = "Seleccioná un área en la que puedas colaborar.";
            if (!Number.isInteger(payload.hoursPerWeek) || payload.hoursPerWeek < 1 || payload.hoursPerWeek > 40) {
                fields.hoursPerWeek = "Ingresá una disponibilidad entre 1 y 40 horas por semana.";
            }
        } else if (payload.type === "difusion") {
            if (!payload.channel || payload.channel.trim().length < 5) {
                fields.channel = "Contanos un poco más sobre tus canales de difusión (mínimo 5 caracteres).";
            }
        }

        return fields;
    }

    /** Texto resumen que se muestra en el panel de éxito tras enviar el formulario. */
    function summaryText(payload) {
        if (payload.type === "dinero") {
            const amount = payload.amount === "otro" ? payload.customAmount : Number(payload.amount);
            const frequency = form.elements.namedItem("frequency").value === "mensual" ? "mensual" : "por única vez";
            return `Donación de ${MV.formatCurrency(amount)} ${frequency}.`;
        }
        if (payload.type === "trabajo") {
            const area = MV.areaLabels[payload.area] || payload.area;
            return `Voluntariado en ${area}, ${payload.hoursPerWeek} horas por semana.`;
        }
        return "Difusión de nuestras campañas.";
    }

    // Envío del formulario: valida, manda a la API, muestra errores o el panel de éxito.
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (submitBtn.disabled) return;
        MV.clearFieldErrors(form);
        MV.showFormAlert(formAlert, "");

        const payload = collectPayload();
        const localErrors = validateLocally(payload);
        if (Object.keys(localErrors).length > 0) {
            MV.showFieldErrors(form, localErrors);
            return;
        }

        MV.setLoading(submitBtn, true, "Enviando…");
        try {
            const data = await MV.api("/api/collaborations", { method: "POST", body: payload });
            if (successReference) successReference.textContent = data.reference;
            if (successSummary) successSummary.textContent = summaryText(payload);
            if (formPanel) formPanel.hidden = true;
            if (successPanel) {
                successPanel.hidden = false;
                successPanel.scrollIntoView({ behavior: "smooth", block: "start" });
                const successTitle = $("#successTitle");
                if (successTitle) successTitle.focus({ preventScroll: true });
            }
        } catch (error) {
            if (error.fields) {
                MV.showFieldErrors(form, error.fields);
            } else {
                MV.showFormAlert(formAlert, error.message);
                formAlert.scrollIntoView({ behavior: "smooth", block: "center" });
            }
        } finally {
            MV.setLoading(submitBtn, false);
        }
    });

    // Botón «Enviar otra colaboración»: limpia todo y vuelve al formulario vacío.
    const resetBtn = $("#resetFormBtn");
    if (resetBtn) {
        resetBtn.addEventListener("click", () => {
            form.reset();
            [dineroSection, trabajoSection, difusionSection].forEach(hideSection);
            syncSections();
            if (otroMontoField) otroMontoField.hidden = true;
            if (canalCount) canalCount.textContent = "0";
            MV.clearFieldErrors(form);
            MV.showFormAlert(formAlert, "");
            if (successPanel) successPanel.hidden = true;
            if (formPanel) formPanel.hidden = false;
            if (formPanel) formPanel.scrollIntoView({ behavior: "smooth", block: "start" });
            const firstName = form.elements.namedItem("name");
            if (firstName) firstName.focus({ preventScroll: true });
        });
    }

    // Estado inicial: todas las secciones específicas ocultas.
    syncSections();
    submitBtn.disabled = false;
})();
