/* Mundo Verde · Página de inicio: proyectos publicados y galería */
(function () {
    "use strict";

    const MV = window.MV;
    const $ = MV.$;
    const $$ = MV.$$;

    /* -------------------------------------------------------- Proyectos -- */

    // Iconos que se van rotando para las tarjetas de proyectos publicados.
    const PROJECT_ICONS = ["school", "droplets", "trees", "house", "recycle", "sun", "bike", "users"];

    /** Construye la tarjeta de un proyecto usando solo textContent (sin HTML dinámico). */
    function projectCard(campaign, index) {
        const card = document.createElement("article");
        card.className = "project-card";

        const iconWrap = document.createElement("span");
        iconWrap.className = "project-card-icon";
        iconWrap.appendChild(MV.icon(PROJECT_ICONS[index % PROJECT_ICONS.length]));
        card.appendChild(iconWrap);

        const title = document.createElement("h3");
        title.textContent = campaign.title;
        card.appendChild(title);

        const description = document.createElement("p");
        description.textContent = campaign.description;
        card.appendChild(description);

        const meta = document.createElement("p");
        meta.className = "project-card-meta";
        meta.appendChild(MV.icon("calendar"));
        meta.appendChild(document.createTextNode(`Actualizado el ${MV.formatDate(campaign.updatedAt)}`));
        card.appendChild(meta);

        return card;
    }

    /** Estado vacío o de error de la grilla de proyectos. */
    function emptyProjects(message) {
        const box = document.createElement("div");
        box.className = "empty-state";
        const icon = document.createElement("span");
        icon.className = "empty-icon";
        icon.appendChild(MV.icon("sprout"));
        const title = document.createElement("strong");
        title.textContent = "Pronto habrá nuevos proyectos";
        const text = document.createElement("p");
        text.textContent = message;
        box.append(icon, title, text);
        return box;
    }

    /** Pide las campañas públicas a la API y arma la sección «Proyectos en curso». */
    async function loadCampaigns() {
        const grid = $("#campaignsGrid");
        const status = $("#campaignsStatus");
        if (!grid) return;

        try {
            const data = await MV.api("/api/campaigns");
            grid.textContent = "";
            if (data.campaigns.length === 0) {
                grid.appendChild(emptyProjects("El equipo de Mundo Verde está preparando las próximas actividades."));
            } else {
                data.campaigns.forEach((campaign, index) => grid.appendChild(projectCard(campaign, index)));
            }
        } catch {
            grid.textContent = "";
            grid.appendChild(emptyProjects("No pudimos cargar los proyectos en este momento. Recargá la página para intentarlo de nuevo."));
        } finally {
            if (status) status.hidden = true;
        }
    }

    /* ---------------------------------------------------------- Galería -- */

    /**
     * Visor ampliado de la galería (<dialog>): navegación con botones y flechas
     * del teclado, contador, cierre con Escape, clic afuera o botón, y bloqueo
     * del scroll de fondo mientras está abierto.
     */
    function initGallery() {
        const items = $$(".gallery-item");
        const dialog = $("#lightbox");
        if (items.length === 0 || !dialog || typeof dialog.showModal !== "function") return;

        const image = $("#lightboxImage");
        const caption = $("#lightboxCaption");
        const counter = $("#lightboxCount");
        const prev = $("#lightboxPrev");
        const next = $("#lightboxNext");
        let current = 0;

        // Actualiza imagen ampliada, epígrafe, contador y botones de navegación.
        const render = () => {
            const item = items[current];
            const img = item.querySelector("img");
            image.src = item.dataset.full || img.src;
            image.alt = img.alt;
            caption.textContent = item.dataset.caption || img.alt;
            counter.textContent = `${current + 1} / ${items.length}`;
            prev.disabled = items.length < 2;
            next.disabled = items.length < 2;
        };

        // Abre el visor en la imagen elegida y bloquea el scroll de fondo.
        const open = (index) => {
            current = index;
            render();
            dialog.showModal();
            document.documentElement.classList.add("no-scroll");
        };

        // Cierra el visor (el evento "close" restaura el scroll).
        const close = () => {
            dialog.close();
        };

        // Avanza o retrocede de forma circular por las imágenes.
        const move = (delta) => {
            current = (current + delta + items.length) % items.length;
            render();
        };

        items.forEach((item, index) => {
            item.addEventListener("click", () => open(index));
        });

        $("#lightboxClose").addEventListener("click", close);
        prev.addEventListener("click", () => move(-1));
        next.addEventListener("click", () => move(1));

        dialog.addEventListener("close", () => document.documentElement.classList.remove("no-scroll"));

        dialog.addEventListener("click", (event) => {
            if (event.target === dialog) close();
        });

        dialog.addEventListener("keydown", (event) => {
            if (event.key === "ArrowLeft") {
                event.preventDefault();
                move(-1);
            } else if (event.key === "ArrowRight") {
                event.preventDefault();
                move(1);
            }
        });
    }

    // Inicialización de la página de inicio.
    loadCampaigns();
    initGallery();
})();
