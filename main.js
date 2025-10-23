/* main.js — Updated delete-list behavior (instant UI removal + async backend delete) */
(() => {
  const API_BASE = "http://localhost:4000/api";
  const LS_KEY = "pm_frontend_backup_v1";

  // elements
  const projectSelect = document.getElementById("projectSelect");
  const newProjectBtn = document.getElementById("newProjectBtn");
  const deleteProjectBtn = document.getElementById("deleteProjectBtn");
  const addListBtn = document.getElementById("addListBtn");
  const boardEl = document.getElementById("board");
  const cardModal = document.getElementById("cardModal");
  const cardTitle = document.getElementById("cardTitle");
  const cardDesc = document.getElementById("cardDesc");
  const saveCardBtn = document.getElementById("saveCardBtn");
  const cancelCardBtn = document.getElementById("cancelCardBtn");
  const deleteCardBtn = document.getElementById("deleteCardBtn");
  const modalTitle = document.getElementById("modalTitle");
  const toastEl = document.getElementById("toast");

  function toast(msg, t = 2500) {
    if (!toastEl) {
      alert(msg);
      return;
    }
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    setTimeout(() => toastEl.classList.add("hidden"), t);
  }

  // app state
  let projects = []; // [{id,name}]
  let currentProject = null; // {id,name}
  let board = { columns: [] }; // { columns: [{id,title,cards:[{id,title,description}]}] }
  let modalContext = null;

  // helper fetch with JSON parse and error handling
  async function safeFetch(url, opts = {}) {
    try {
      const res = await fetch(
        url,
        Object.assign(
          {
            headers: { "Content-Type": "application/json" },
            credentials: "include",
          },
          opts
        )
      );
      if (!res.ok) {
        const text = await res.text().catch(() => res.statusText);
        return { ok: false, status: res.status, error: text };
      }
      const data = await res.json().catch(() => null);
      return { ok: true, data };
    } catch (err) {
      return { ok: false, error: err.message || "network error" };
    }
  }

  /* ---------- backup utilities ---------- */
  function saveBackup() {
    try {
      const payload = { projects, currentProject, board, savedAt: Date.now() };
      localStorage.setItem(LS_KEY, JSON.stringify(payload));
    } catch (e) {
      console.warn("saveBackup failed", e);
    }
  }
  function loadBackup() {
    try {
      return JSON.parse(localStorage.getItem(LS_KEY)) || {};
    } catch (e) {
      return {};
    }
  }

  /* ---------- projects ---------- */
  async function loadProjects() {
    const r = await safeFetch(`${API_BASE}/projects`);
    if (r.ok) {
      projects = r.data || [];
      saveBackup();
    } else {
      const bk = loadBackup();
      projects = bk.projects || [];
      toast("Backend unreachable — using local projects");
    }
    renderProjectSelect();
    if (!currentProject && projects[0]) selectProject(projects[0].id);
  }

  async function createProject(name) {
    const r = await safeFetch(`${API_BASE}/projects`, {
      method: "POST",
      body: JSON.stringify({ name }),
    });
    if (r.ok && r.data) {
      projects.unshift(r.data);
      saveBackup();
      renderProjectSelect();
      selectProject(r.data.id);
      toast("Project created");
    } else {
      // fallback local project
      const id = `local-${Date.now()}`;
      const p = { id, name };
      projects.unshift(p);
      saveBackup();
      renderProjectSelect();
      selectProject(id);
      toast("Project created locally (backend unavailable)");
    }
  }

  async function deleteProject(projectId) {
    if (!confirm("Delete this project? This cannot be undone.")) return;
    // remove locally first
    projects = projects.filter((p) => String(p.id) !== String(projectId));
    if (currentProject && String(currentProject.id) === String(projectId)) {
      currentProject = projects[0] || null;
    }
    renderProjectSelect();
    saveBackup();
    renderBoard();
    // try backend delete in background
    const r = await safeFetch(`${API_BASE}/projects/${projectId}`, {
      method: "DELETE",
    });
    if (r.ok) toast("Project deleted");
    else toast("Project removed locally (backend offline)");
  }

  function renderProjectSelect() {
    projectSelect.innerHTML = "";
    projects.forEach((p) => {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.name;
      projectSelect.appendChild(opt);
    });
    if (currentProject) projectSelect.value = currentProject.id;
  }

  projectSelect.addEventListener("change", () => {
    selectProject(projectSelect.value);
  });

  newProjectBtn.addEventListener("click", async () => {
    const name = prompt("Project name:");
    if (!name) return;
    await createProject(name);
  });

  deleteProjectBtn.addEventListener("click", async () => {
    if (!currentProject) return toast("No project selected");
    await deleteProject(currentProject.id);
  });

  /* ---------- board ---------- */
  async function loadBoard(projectId) {
    const r = await safeFetch(`${API_BASE}/projects/${projectId}/board`);
    if (r.ok) {
      board = r.data || { columns: [] };
      saveBackup();
    } else {
      const bk = loadBackup();
      board = bk.board || { columns: [] };
      toast("Board loaded from local backup (backend unreachable)");
    }
    renderBoard();
  }

  async function createList(title) {
    if (!title) return;
    // local optimistic add
    const id = `local-col-${Date.now()}`;
    const newCol = { id, title, cards: [] };
    board.columns.push(newCol);
    renderBoard();
    saveBackup();
    // attempt backend persist (replace id if server returns one)
    const r = await safeFetch(
      `${API_BASE}/projects/${currentProject.id}/columns`,
      { method: "POST", body: JSON.stringify({ title }) }
    );
    if (r.ok && r.data && r.data.id) {
      // replace local id
      const c = board.columns.find((c) => c.id === id);
      if (c) c.id = r.data.id;
      saveBackup();
      renderBoard();
      toast("List created");
    } else {
      toast("List added locally (backend offline)");
    }
  }

  // NEW: deleteList — immediate UI removal + async backend delete
  async function deleteList(columnId) {
    if (!confirm("Delete this list and all its cards?")) return;
    // remove locally immediately
    board.columns = board.columns.filter(
      (c) => String(c.id) !== String(columnId)
    );
    renderBoard();
    saveBackup();

    // attempt backend delete (fire-and-forget)
    try {
      const r = await safeFetch(
        `${API_BASE}/projects/${currentProject.id}/columns/${columnId}`,
        { method: "DELETE" }
      );
      if (r.ok) {
        toast("List deleted");
      } else {
        console.warn("Backend delete list failed", r.error || r);
        toast("List deleted locally (backend failed)");
      }
    } catch (e) {
      console.warn("Network error deleting list", e);
      toast("List deleted locally (network error)");
    }
  }

  // create card in column
  async function createCard(columnId, title, description = "") {
    if (!title) return;
    const tempId = `local-card-${Date.now()}`;
    const col = board.columns.find((c) => String(c.id) === String(columnId));
    if (!col) return;
    const newCard = { id: tempId, title, description };
    col.cards.push(newCard);
    renderBoard();
    saveBackup();

    const r = await safeFetch(
      `${API_BASE}/projects/${currentProject.id}/columns/${columnId}/cards`,
      {
        method: "POST",
        body: JSON.stringify({ title, description }),
      }
    );
    if (r.ok && r.data && r.data.id) {
      // replace temp id
      const idx = col.cards.findIndex((cc) => cc.id === tempId);
      if (idx !== -1) col.cards[idx] = r.data;
      saveBackup();
      renderBoard();
      toast("Card added");
    } else {
      toast("Card added locally (backend offline)");
    }
  }

  async function deleteCard(columnId, cardId) {
    if (!confirm("Delete this card?")) return;
    const col = board.columns.find((c) => String(c.id) === String(columnId));
    if (!col) return;
    // remove locally
    col.cards = col.cards.filter((c) => String(c.id) !== String(cardId));
    renderBoard();
    saveBackup();
    // attempt backend delete
    const r = await safeFetch(
      `${API_BASE}/projects/${currentProject.id}/cards/${cardId}`,
      { method: "DELETE" }
    );
    if (r.ok) toast("Card deleted");
    else toast("Card removed locally (backend offline)");
  }

  async function moveCard(
    srcColId,
    srcIndex,
    destColId,
    destIndex = undefined
  ) {
    const src = board.columns.find((c) => String(c.id) === String(srcColId));
    const dest = board.columns.find((c) => String(c.id) === String(destColId));
    if (!src || !dest) return;
    const [card] = src.cards.splice(srcIndex, 1);
    if (!card) return;
    if (destIndex === undefined) dest.cards.push(card);
    else dest.cards.splice(destIndex, 0, card);
    renderBoard();
    saveBackup();
    // try to persist move
    const r = await safeFetch(
      `${API_BASE}/projects/${currentProject.id}/cards/${card.id}/move`,
      { method: "POST", body: JSON.stringify({ toColumnId: destColId }) }
    );
    if (r.ok) {
      saveBackup();
    } else toast("Move saved locally (backend offline)");
  }

  /* ---------- rendering ---------- */
  function renderBoard() {
    boardEl.innerHTML = "";
    board.columns.forEach((col, colIndex) => {
      const listWrap = document.createElement("div");
      listWrap.className = "list";
      listWrap.dataset.colId = col.id;

      // header
      const header = document.createElement("div");
      header.className = "list-header";
      const title = document.createElement("h3");
      title.textContent = col.title;
      header.appendChild(title);

      // delete list button (calls deleteList)
      const deleteListBtn = document.createElement("button");
      deleteListBtn.className = "btn small";
      deleteListBtn.textContent = "Delete List";
      deleteListBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        deleteList(col.id);
      });
      header.appendChild(deleteListBtn);

      listWrap.appendChild(header);

      const cardsWrap = document.createElement("div");
      cardsWrap.className = "cards";
      cardsWrap.addEventListener("dragover", (e) => e.preventDefault());
      cardsWrap.addEventListener("drop", (e) => {
        e.preventDefault();
        try {
          const payload = JSON.parse(e.dataTransfer.getData("text/plain"));
          moveCard(payload.colId, payload.index, col.id, undefined);
        } catch (err) {
          console.warn(err);
        }
      });

      (col.cards || []).forEach((card, cardIndex) => {
        const cardEl = document.createElement("div");
        cardEl.className = "card";
        cardEl.draggable = true;
        cardEl.innerHTML = `<strong>${escapeHtml(
          card.title
        )}</strong><div class="meta"><span class="small">${escapeHtml(
          card.description || ""
        )}</span></div>`;

        cardEl.addEventListener("dragstart", (e) => {
          e.dataTransfer.setData(
            "text/plain",
            JSON.stringify({ colId: col.id, index: cardIndex })
          );
          e.dataTransfer.effectAllowed = "move";
        });
        cardEl.addEventListener("dragover", (e) => e.preventDefault());
        cardEl.addEventListener("drop", (e) => {
          e.preventDefault();
          try {
            const payload = JSON.parse(e.dataTransfer.getData("text/plain"));
            moveCard(payload.colId, payload.index, col.id, cardIndex);
          } catch (err) {
            console.warn(err);
          }
        });

        // delete card button
        const delBtn = document.createElement("button");
        delBtn.className = "btn small";
        delBtn.style.marginTop = "6px";
        delBtn.textContent = "Delete";
        delBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          deleteCard(col.id, card.id);
        });
        cardEl.appendChild(delBtn);

        cardsWrap.appendChild(cardEl);
      });

      // add card button under list
      const addCardBtn = document.createElement("button");
      addCardBtn.className = "add-card";
      addCardBtn.textContent = "+ Add card";
      addCardBtn.addEventListener("click", () =>
        openCardEditor(col.id, null, "", "")
      );

      listWrap.appendChild(cardsWrap);
      listWrap.appendChild(addCardBtn);
      boardEl.appendChild(listWrap);
    });
  }

  /* ---------- modal / card editor ---------- */
  function openCardEditor(
    columnId,
    cardId = null,
    title = "",
    description = ""
  ) {
    modalContext = { columnId, cardId };
    if (cardModal) {
      cardTitle.value = title || "";
      cardDesc.value = description || "";
      modalTitle.textContent = cardId ? "Edit Card" : "Add Card";
      deleteCardBtn.classList.toggle("hidden", !cardId);
      cardModal.classList.remove("hidden");
      cardTitle.focus();
    }
  }
  if (cancelCardBtn)
    cancelCardBtn.addEventListener("click", () => {
      cardModal.classList.add("hidden");
      modalContext = null;
    });
  if (saveCardBtn)
    saveCardBtn.addEventListener("click", async () => {
      const title = cardTitle.value.trim();
      const desc = cardDesc.value.trim();
      if (!title) return alert("Title required");
      if (!modalContext) return;
      if (modalContext.cardId) {
        // edit local only (adapt to PATCH endpoint if available)
        const col = board.columns.find(
          (c) => String(c.id) === String(modalContext.columnId)
        );
        const card =
          col &&
          col.cards.find((c) => String(c.id) === String(modalContext.cardId));
        if (card) {
          card.title = title;
          card.description = desc;
          saveBackup();
          renderBoard();
          toast("Card updated (local)");
        }
      } else {
        await createCard(modalContext.columnId, title, desc);
      }
      cardModal.classList.add("hidden");
      modalContext = null;
    });
  if (deleteCardBtn)
    deleteCardBtn.addEventListener("click", async () => {
      if (!modalContext || !modalContext.cardId) return;
      await deleteCard(modalContext.columnId, modalContext.cardId);
      cardModal.classList.add("hidden");
      modalContext = null;
    });

  /* ---------- add list flow ---------- */
  if (addListBtn)
    addListBtn.addEventListener("click", async () => {
      const title = prompt("List name:");
      if (!title) return;
      await createList(title);
    });

  /* ---------- select project ---------- */
  async function selectProject(projectId) {
    const p = projects.find((x) => String(x.id) === String(projectId));
    if (!p) return;
    currentProject = p;
    projectSelect.value = p.id;
    await loadBoard(p.id);
  }

  /* ---------- utils ---------- */
  function escapeHtml(s) {
    if (!s) return "";
    return s.replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        }[c])
    );
  }

  /* ---------- init ---------- */
  (async function init() {
    try {
      const bk = loadBackup();
      if (bk.projects) {
        projects = bk.projects;
        currentProject = bk.currentProject;
        board = bk.board || { columns: [] };
        renderProjectSelect();
        if (currentProject) {
          projectSelect.value = currentProject.id;
          renderBoard();
        }
      }
    } catch (e) {
      /* ignore */
    }

    await loadProjects();
  })();
})();
