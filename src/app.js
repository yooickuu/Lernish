import { LEVELS } from "./config.js";
import { createPosterPlaceholder, fetchMovieDetails } from "./services/tmdb.js";
import { CinePlayer } from "./player/player.js";

const THEME_STORAGE_KEY = "cinelevel-theme";

const SVG_ICONS = {
  star: `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  chevronLeft: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>`,
  chevronRight: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>`,
  arrowRight: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`
};

const state = {
  movies: [],
  selectedMovie: null
};

const els = {
  brandLogo: document.getElementById("brand-logo"),
  themeToggleBtn: document.getElementById("theme-toggle-btn"),
  catalogView: document.getElementById("catalog-view"),
  levelsContainer: document.getElementById("levels-container"),
  levelView: document.getElementById("level-view"),
  levelBackBtn: document.getElementById("level-back-btn"),
  levelViewTitle: document.getElementById("level-view-title"),
  levelViewBadge: document.getElementById("level-view-badge"),
  levelViewCount: document.getElementById("level-view-count"),
  levelGrid: document.getElementById("level-grid"),
  modalBackdrop: document.getElementById("movie-modal-backdrop"),
  modalCloseBtn: document.getElementById("modal-close-btn"),
  modalLevelBadge: document.getElementById("modal-level-badge"),
  modalRatingBadge: document.getElementById("modal-rating-badge"),
  modalTitleRu: document.getElementById("modal-title-ru"),
  modalTitleEn: document.getElementById("modal-title-en"),
  modalYear: document.getElementById("modal-year"),
  modalDuration: document.getElementById("modal-duration"),
  modalDescription: document.getElementById("modal-description"),
  modalPoster: document.getElementById("modal-poster"),
  modalWatchBtn: document.getElementById("modal-watch-btn")
};

const player = new CinePlayer();

function initTheme() {
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  const theme = saved === "light" || saved === "dark" ? saved : "dark";
  document.documentElement.setAttribute("data-theme", theme);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "dark";
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem(THEME_STORAGE_KEY, next);
}

function getLevelMeta(levelId) {
  return LEVELS.find((lvl) => lvl.id === levelId) || LEVELS[0];
}

function createMovieCard(movie) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "movie-card";
  card.setAttribute("aria-label", `${movie.titleRu} (${movie.year})`);

  const posterBox = document.createElement("div");
  posterBox.className = "movie-poster-box";

  const img = document.createElement("img");
  img.className = "movie-poster";
  img.src = movie.poster;
  img.alt = movie.titleRu;
  img.loading = "lazy";
  img.addEventListener("error", () => {
    img.src = createPosterPlaceholder(movie.titleEn);
  }, { once: true });

  const ratingPill = document.createElement("span");
  ratingPill.className = "movie-rating-pill";
  ratingPill.innerHTML = `${SVG_ICONS.star}<span>${movie.rating.toFixed(1)}</span>`;

  posterBox.append(img, ratingPill);

  const body = document.createElement("div");
  body.className = "movie-card-body";

  const title = document.createElement("h3");
  title.className = "movie-card-title";
  title.textContent = movie.titleRu;

  const meta = document.createElement("span");
  meta.className = "movie-card-meta";
  meta.textContent = `${movie.year} · ${movie.titleEn}`;

  body.append(title, meta);
  card.append(posterBox, body);

  card.addEventListener("click", () => openMovieIsland(movie));
  return card;
}

function renderCatalogRows() {
  els.levelsContainer.innerHTML = "";

  for (const level of LEVELS) {
    const levelMovies = state.movies.filter((m) => m.level === level.id).slice(0, 10);

    const row = document.createElement("section");
    row.className = "level-row";
    row.dataset.level = level.id;

    const header = document.createElement("div");
    header.className = "level-row-header";

    const titleWrap = document.createElement("div");
    titleWrap.className = "level-title-wrap";

    const h2 = document.createElement("h2");
    h2.className = "level-row-title";
    h2.textContent = level.title;

    const badge = document.createElement("span");
    badge.className = "level-badge";
    badge.textContent = level.cefr;

    titleWrap.append(h2, badge);
    header.appendChild(titleWrap);

    const carouselWrap = document.createElement("div");
    carouselWrap.className = "carousel-wrap";

    const track = document.createElement("div");
    track.className = "movie-track";

    for (const movie of levelMovies) {
      track.appendChild(createMovieCard(movie));
    }

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "more-card";
    moreBtn.innerHTML = `
      <span class="more-card-icon">${SVG_ICONS.arrowRight}</span>
      <span class="more-card-label">Ещё</span>
    `;
    moreBtn.addEventListener("click", () => openLevelView(level.id));
    track.appendChild(moreBtn);

    const leftArrow = document.createElement("button");
    leftArrow.type = "button";
    leftArrow.className = "scroll-arrow scroll-arrow--left";
    leftArrow.setAttribute("aria-label", `Прокрутить ${level.title} влево`);
    leftArrow.innerHTML = SVG_ICONS.chevronLeft;
    leftArrow.addEventListener("click", () => {
      track.scrollBy({ left: -620, behavior: "smooth" });
    });

    const rightArrow = document.createElement("button");
    rightArrow.type = "button";
    rightArrow.className = "scroll-arrow scroll-arrow--right";
    rightArrow.setAttribute("aria-label", `Прокрутить ${level.title} вправо`);
    rightArrow.innerHTML = SVG_ICONS.chevronRight;
    rightArrow.addEventListener("click", () => {
      track.scrollBy({ left: 620, behavior: "smooth" });
    });

    carouselWrap.append(leftArrow, track, rightArrow);
    row.append(header, carouselWrap);
    els.levelsContainer.appendChild(row);
  }
}

function openLevelView(levelId) {
  const level = getLevelMeta(levelId);
  const levelMovies = state.movies.filter((m) => m.level === level.id);

  els.levelViewTitle.textContent = level.title;
  els.levelViewBadge.textContent = level.cefr;
  els.levelViewCount.textContent = `${levelMovies.length}`;

  els.levelGrid.innerHTML = "";
  for (const movie of levelMovies) {
    els.levelGrid.appendChild(createMovieCard(movie));
  }

  els.catalogView.classList.add("hidden");
  els.levelView.classList.remove("hidden");
  els.levelView.setAttribute("aria-hidden", "false");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function closeLevelView() {
  els.levelView.classList.add("hidden");
  els.levelView.setAttribute("aria-hidden", "true");
  els.catalogView.classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderIslandContent(movie) {
  const level = getLevelMeta(movie.level);
  els.modalLevelBadge.textContent = `${level.title} · ${level.cefr}`;
  els.modalRatingBadge.innerHTML = `${SVG_ICONS.star}<span>${movie.rating.toFixed(1)}</span>`;
  els.modalTitleRu.textContent = movie.titleRu;
  els.modalTitleEn.textContent = movie.titleEn;
  els.modalYear.textContent = String(movie.year);
  els.modalDuration.textContent = movie.duration;
  els.modalDescription.textContent = movie.description;

  els.modalPoster.src = movie.posterHigh || movie.poster;
  els.modalPoster.alt = movie.titleRu;
  els.modalPoster.onerror = () => {
    els.modalPoster.src = createPosterPlaceholder(movie.titleEn);
  };
}

async function openMovieIsland(movie) {
  state.selectedMovie = movie;
  renderIslandContent(movie);

  els.modalBackdrop.classList.remove("hidden");
  els.modalBackdrop.setAttribute("aria-hidden", "false");
  document.body.classList.add("no-scroll");

  const enriched = await fetchMovieDetails(movie);
  if (state.selectedMovie && state.selectedMovie.id === movie.id) {
    state.selectedMovie = enriched;
    renderIslandContent(enriched);
  }
}

function closeMovieIsland() {
  els.modalBackdrop.classList.add("hidden");
  els.modalBackdrop.setAttribute("aria-hidden", "true");
  document.body.classList.remove("no-scroll");
}

function bindUI() {
  els.themeToggleBtn.addEventListener("click", toggleTheme);
  els.levelBackBtn.addEventListener("click", closeLevelView);
  els.brandLogo.addEventListener("click", (e) => {
    e.preventDefault();
    closeLevelView();
  });

  els.modalCloseBtn.addEventListener("click", closeMovieIsland);
  els.modalBackdrop.addEventListener("click", (e) => {
    if (e.target === els.modalBackdrop) {
      closeMovieIsland();
    }
  });

  els.modalWatchBtn.addEventListener("click", () => {
    if (!state.selectedMovie) return;
    const movieToPlay = state.selectedMovie;
    closeMovieIsland();
    player.open(movieToPlay);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !els.modalBackdrop.classList.contains("hidden")) {
      closeMovieIsland();
    }
  });
}

async function init() {
  initTheme();
  bindUI();
  try {
    const res = await fetch("./src/data/movies.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.movies = await res.json();
    renderCatalogRows();
  } catch (err) {
    els.levelsContainer.innerHTML = `<div style="padding: 28px; color: #ef4444;">Ошибка загрузки каталога (${err.message})</div>`;
  }
}

init();
