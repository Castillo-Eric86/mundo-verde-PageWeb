/* Mundo Verde · Página de acceso para miembros: inicio de sesión del equipo */
(function () {
    "use strict";

    const MV = window.MV;
    const $ = MV.$;

    /**
     * Formulario de acceso del equipo: valida lo mínimo en el cliente, envía
     * las credenciales a /api/auth/login, guarda el token CSRF y entra al panel.
     * Si ya hay una sesión activa, muestra un acceso directo en lugar del formulario.
     */
    function initLogin() {
        const form = $("#loginForm");
        if (!form) return;

        const alertBox = $("#errorAlIngresar");
        const submit = $("#loginSubmit");

        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (submit.disabled) return;
            MV.clearFieldErrors(form);
            MV.showFormAlert(alertBox, "");

            const username = form.elements.namedItem("username").value.trim();
            const password = form.elements.namedItem("password").value;

            const fields = {};
            if (!username) fields.username = "Ingresá tu usuario.";
            if (!password) fields.password = "Ingresá tu contraseña.";
            if (Object.keys(fields).length > 0) {
                MV.showFieldErrors(form, fields);
                return;
            }

            MV.setLoading(submit, true, "Ingresando…");
            try {
                const data = await MV.api("/api/auth/login", {
                    method: "POST",
                    body: { username, password },
                });
                MV.csrfToken = data.csrfToken;
                window.location.href = "admin.html";
            } catch (error) {
                MV.setLoading(submit, false);
                if (error.fields) {
                    // El foco y el aria-invalid ya los maneja showFieldErrors.
                    MV.showFieldErrors(form, error.fields);
                } else {
                    // Credenciales incorrectas o límite de intentos: se limpia solo la clave.
                    MV.showFormAlert(alertBox, error.message);
                    if (error.status === 429) alertBox.focus?.();
                    const passwordInput = form.elements.namedItem("password");
                    passwordInput.value = "";
                    passwordInput.focus();
                }
            }
        });

        submit.disabled = false;

        // Si ya hay una sesión activa en este navegador, se ofrece ir directo al panel.
        MV.api("/api/session")
            .then((data) => {
                if (!data.authenticated) return;
                MV.csrfToken = data.csrfToken;
                const active = $("#sessionActive");
                const name = $("#sessionUserName");
                if (active && name) {
                    name.textContent = data.user.displayName || data.user.username;
                    active.hidden = false;
                    form.hidden = true;
                }
            })
            .catch(() => {
                /* Sin conexión con la API: el formulario sigue funcionando. */
            });
    }

    // Inicialización de la página de acceso.
    initLogin();
})();
