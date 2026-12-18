import { similarTitles } from './services/similar.js';
import { initWinter } from './seasonal/winter.js';
import { prepareVideoStreams } from './services/streams.js';
import { initMobileHeader } from './ui/mobile-header.js';
import { initMobilePlayerControls } from './ui/mobile-player-controls.js';
import { createSearch } from './ui/search.js';
import { brandAvatar } from './ui/avatar.js';
import { initProfile } from './ui/profile.js';
import { account, favoriteKey, toggleFavorite, canWatch } from './services/account.js';
import { formatDuration } from "./services/format.js";
import { LEVELS, MEDIA_PROXY_URL } from "./config.js";
import { createPosterPlaceholder, fetchMovieDetails, tmdbRequest } from "./services/tmdb.js";
import { LernishPlayer } from "./player/player.js";

const THEME_STORAGE_KEY = "lernish-theme";

const SVG_ICONS = {
  star: `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  chevronLeft: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>`,
  chevronRight: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>`,
  arrowRight: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`
};

const preview=document.getElementById('catalog-preview');
const catalogStatus=new Map();
const state = {
  movies: preview ? JSON.parse(preview.textContent) : [],
  mediaType: "movie",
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

const player = new LernishPlayer();
initMobilePlayerControls();
let relatedVersion=0;
window.addEventListener('lernish-watch-open',async event=>{
  const movie=event.detail,version=++relatedVersion,host=document.getElementById('related-titles');
  const render=(current,recommendations=[])=>{
    if(version!==relatedVersion)return;host.replaceChildren();
    for(const item of similarTitles(current,state.movies,recommendations)){
      const button=document.createElement('button');button.type='button';button.className='related-card';
      const img=document.createElement('img');img.src=item.poster;img.alt='';img.loading='lazy';img.decoding='async';
      img.onerror=()=>{img.onerror=null;img.src=createPosterPlaceholder(item.titleEn)};
      const body=document.createElement('span'),title=document.createElement('strong'),meta=document.createElement('small');
      title.textContent=item.titleEn;meta.textContent=`${item.type==='tv'?'Series':'Movie'} · ${item.year||''}`;body.append(title,meta);button.append(img,body);
      button.onclick=()=>{if(!canWatch(item.type)){window.dispatchEvent(new CustomEvent('lernish-access-required',{detail:{type:item.type||'movie'}}));return;}player.open(item);};host.append(button);
    }
  };
  render(movie);
  const [details,recommended]=await Promise.allSettled([fetchMovieDetails(movie),tmdbRequest(`${movie.type==='tv'?'tv':'movie'}/${movie.tmdbId}/recommendations`)]);
  render(details.status==='fulfilled'?details.value:movie,recommended.status==='fulfilled'?recommended.value.results||[]:[]);
});

const makeSearch=()=>createSearch(()=>state.movies,openMovieIsland);
document.querySelector('.brand-mark').replaceChildren(brandAvatar());
document.querySelector('.header-actions').before(makeSearch());
initMobileHeader();
initProfile(saved => { const movie=state.movies.find(m=>favoriteKey(m)===favoriteKey(saved));if(movie)openMovieIsland(movie); });
const favoriteBtn=document.getElementById('favorite-btn');
function syncFavorite(){
  favoriteBtn.disabled=!account.ready||(Boolean(account.user)&&!account.libraryReady);
  const checking=Boolean(account.user&&!account.ready);
  els.modalWatchBtn.disabled=checking;
  els.modalWatchBtn.querySelector('span').textContent=!account.user?'Sign Up to Watch':checking?'Checking access…':'Watch';
  const saved=Boolean(state.selectedMovie&&account.favorites.some(x=>x.key===favoriteKey(state.selectedMovie)));
  favoriteBtn.textContent=saved?'Saved to favourites':'Add to favourites';
  favoriteBtn.classList.toggle('is-saved',saved);
  favoriteBtn.setAttribute('aria-pressed',String(saved));
}
favoriteBtn.onclick=async()=>{if(!state.selectedMovie)return;try{await toggleFavorite(state.selectedMovie)}catch{syncFavorite();favoriteBtn.title='Unable to save. Please try again.'}};
window.addEventListener('lernish-account',()=>{syncFavorite();if(account.ready&&player.playingMovie&&!canWatch(player.playingMovie.type)&&!player.overlay.classList.contains('hidden')){const type=player.playingMovie.type||'movie';player.close();window.dispatchEvent(new CustomEvent(account.user?'lernish-access-required':'lernish-auth-required',{detail:{type}}));}});
let islandCloseTimer;

function initTheme() {
  const saved = (() => { try { return localStorage.getItem(THEME_STORAGE_KEY); } catch { return null; } })();
  const theme = saved === "light" || saved === "dark" ? saved : "dark";
  document.documentElement.setAttribute("data-theme", theme);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "dark";
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch {}
}

function getLevelMeta(levelId) {
  return LEVELS.find((lvl) => lvl.id === levelId) || LEVELS[0];
}

function createMovieCard(movie, eager=false, inRow=false) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "movie-card";
  card.setAttribute("aria-label", `${movie.titleEn} (${movie.year})`);

  const posterBox = document.createElement("div");
  posterBox.className = "movie-poster-box";

  const img = document.createElement("img");
  img.className = "movie-poster";
  img.alt = movie.titleEn;
  img.loading = inRow ? "eager" : "lazy";
  img.decoding="async";img.fetchPriority=eager?"auto":"low";
  img.src = inRow ? movie.poster.replace('/w500/','/w342/') : movie.poster;
  img.addEventListener("error", () => {
    if(img.src!==movie.poster){
      img.onerror=()=>{img.onerror=null;img.src=createPosterPlaceholder(movie.titleEn);};
      img.src=movie.poster;
      return;
    }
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
  title.textContent = movie.titleEn;
  title.title = movie.titleEn;

  const meta = document.createElement("span");
  meta.className = "movie-card-meta";
  meta.textContent = `${movie.year} · ${formatDuration(movie.runtimeMinutes || movie.duration)}`;

  body.append(title, meta);
  card.append(posterBox, body);

  let hoverTimer;
  card.addEventListener('pointerenter',event=>{
    if(event.pointerType==='touch')return;
    clearTimeout(hoverTimer);
    hoverTimer=setTimeout(()=>warmMovie(movie),120);
  });
  card.addEventListener('touchstart',()=>warmMovie(movie,false),{passive:true});
  card.addEventListener('pointerleave',()=>clearTimeout(hoverTimer));
  card.addEventListener("click", () => openMovieIsland(movie));
  return card;
}

function catalogNotice(host,type){
  const failed=catalogStatus.get(type)==='error';
  const notice=document.createElement(failed?'button':'p');
  notice.className='catalog-notice';
  notice.setAttribute('role',failed?'button':'status');
  notice.textContent=failed?'Could not load the full catalogue. Retry':'Loading…';
  if(failed){
    notice.classList.add('btn-surface');
    notice.onclick=()=>loadCatalogue(type==='movie'?'movies':'series',type);
  }
  host.append(notice);
}

function renderCatalogRows() {
  els.levelsContainer.replaceChildren();
  if(!state.movies.some(m=>(m.type||'movie')===state.mediaType)){
    catalogNotice(els.levelsContainer,state.mediaType);
    return;
  }

  for (const level of LEVELS) {
    const levelMovies = state.movies.filter((m) => m.level === level.id && (m.type || "movie") === state.mediaType).slice(0, 10);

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

    const visibleCount=level===LEVELS[0]?Math.ceil(innerWidth/(innerWidth<=760?156:202)):0;
    for (const [index,movie] of levelMovies.entries()) {
      track.appendChild(createMovieCard(movie,index<visibleCount,true));
    }

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "more-card";
    moreBtn.innerHTML = `
      <span class="more-card-icon">${SVG_ICONS.arrowRight}</span>
      <span class="more-card-label">More</span>
    `;
    moreBtn.addEventListener("click", () => openLevelView(level.id));
    track.appendChild(moreBtn);

    const leftArrow = document.createElement("button");
    leftArrow.type = "button";
    leftArrow.className = "scroll-arrow scroll-arrow--left";
    leftArrow.setAttribute("aria-label", `Scroll ${level.title} left`);
    leftArrow.innerHTML = SVG_ICONS.chevronLeft;
    leftArrow.addEventListener("click", () => {
      track.scrollBy({ left: -620, behavior: "smooth" });
    });

    const rightArrow = document.createElement("button");
    rightArrow.type = "button";
    rightArrow.className = "scroll-arrow scroll-arrow--right";
    rightArrow.setAttribute("aria-label", `Scroll ${level.title} right`);
    rightArrow.innerHTML = SVG_ICONS.chevronRight;
    rightArrow.addEventListener("click", () => {
      track.scrollBy({ left: 620, behavior: "smooth" });
    });

    carouselWrap.append(leftArrow, track, rightArrow);
    row.append(header, carouselWrap);
    els.levelsContainer.appendChild(row);
  }
}

function openLevelView(levelId,refresh=false) {
  state.openLevel=levelId;
  const level = getLevelMeta(levelId);
  const levelMovies = state.movies.filter((m) => m.level === level.id && (m.type || "movie") === state.mediaType);

  els.levelViewTitle.textContent = level.title;
  els.levelViewBadge.textContent = level.cefr;
  els.levelViewCount.textContent = `${levelMovies.length}`;

  els.levelGrid.innerHTML = "";
  for (const movie of levelMovies) {
    els.levelGrid.appendChild(createMovieCard(movie));
  }

  if(catalogStatus.get(state.mediaType)!=='ready')catalogNotice(els.levelGrid,state.mediaType);
  if(refresh)return;
  els.catalogView.classList.add("hidden");
  els.levelView.classList.remove("hidden");
  els.levelView.setAttribute("aria-hidden", "false");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function closeLevelView() {
  state.openLevel=null;
  els.levelView.classList.add("hidden");
  els.levelView.setAttribute("aria-hidden", "true");
  els.catalogView.classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderIslandContent(movie) {
  syncFavorite();
  const level = getLevelMeta(movie.level);
  els.modalLevelBadge.textContent = `${level.title} · ${level.cefr}`;
  els.modalRatingBadge.innerHTML = `${SVG_ICONS.star}<span>${movie.rating.toFixed(1)}</span>`;
  els.modalTitleRu.textContent = movie.titleEn;
  els.modalTitleEn.textContent = "";
  els.modalTitleEn.classList.add("hidden");
  els.modalYear.textContent = String(movie.year);
  els.modalDuration.textContent = formatDuration(movie.runtimeMinutes || movie.duration);
  els.modalDescription.textContent = movie.description;

  els.modalPoster.src = movie.posterHigh || movie.poster;
  els.modalPoster.alt = movie.titleEn;
  els.modalPoster.onerror = () => {
    els.modalPoster.onerror = null;
    els.modalPoster.src = createPosterPlaceholder(movie.titleEn);
  };
}

function warmMovie(movie){
  if(canWatch(movie.type))prepareVideoStreams();
}
async function openMovieIsland(movie) {
  clearTimeout(islandCloseTimer);
  els.modalBackdrop.classList.remove("closing");
  state.selectedMovie = movie;
  renderIslandContent(movie);

  els.modalBackdrop.classList.remove("hidden");
  els.modalBackdrop.setAttribute("aria-hidden", "false");
  document.body.classList.add("no-scroll");

  clearTimeout(state.streamWarmTimer);
  warmMovie(movie);
  if(account.user && canWatch(movie.type))player.prepare(movie);
  const enriched = await fetchMovieDetails(movie);
  if (state.selectedMovie && state.selectedMovie.id === movie.id) {
    state.selectedMovie = enriched;
    renderIslandContent(enriched);
  }
}

function closeMovieIsland() {
  clearTimeout(state.streamWarmTimer);
  els.modalBackdrop.classList.add("closing");
  islandCloseTimer = setTimeout(() => { els.modalBackdrop.classList.add("hidden"); els.modalBackdrop.classList.remove("closing"); }, 180);
  els.modalBackdrop.setAttribute("aria-hidden", "true");
  document.body.classList.remove("no-scroll");
}

function bindUI() {
  const tabs = [...document.querySelectorAll(".catalog-tab")];
  const selectTab = tab => {
    if(location.hash==='#profile')location.hash='home';
    state.mediaType = tab.dataset.type;
    for(const button of tabs) {
      const active = button === tab;
      button.classList.toggle("active",active);
      button.setAttribute("aria-selected",String(active));
      button.tabIndex = active ? 0 : -1;
    }
    closeLevelView();
    renderCatalogRows();
  };
  for(const tab of tabs) {
    tab.addEventListener("click",()=>selectTab(tab));
    tab.addEventListener("keydown",event=>{
      if(["ArrowLeft","ArrowRight"].includes(event.key)) {
        event.preventDefault();
        const other = tabs.find(t=>t!==tab); other.focus(); selectTab(other);
      }
    });
  }

  els.themeToggleBtn.addEventListener("click", toggleTheme);
  els.levelBackBtn.addEventListener("click", closeLevelView);
  els.brandLogo.addEventListener("click", (e) => {
    e.preventDefault();
    location.hash='home';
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
    if(!account.user){window.dispatchEvent(new Event('lernish-auth-required'));return;}
    if(!canWatch(movieToPlay.type)){window.dispatchEvent(new CustomEvent('lernish-access-required',{detail:{type:movieToPlay.type||'movie'}}));return;}
    player.open(movieToPlay);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !els.modalBackdrop.classList.contains("hidden")) {
      closeMovieIsland();
    }
  });
}

async function loadCatalogue(name,type){
  if(catalogStatus.get(type)==='loading')return;
  const hasPreview=state.movies.some(m=>(m.type||'movie')===type);
  const update=()=>{
    if(state.mediaType!==type)return;
    if(!hasPreview)renderCatalogRows();
    if(state.openLevel)openLevelView(state.openLevel,true);
  };
  const retry=catalogStatus.get(type)==='error';
  catalogStatus.set(type,'loading');
  if(retry)update();
  for(let attempt=0;attempt<2;attempt++){
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),15000);
    try{
      const response=await fetch(new URL('./data/'+name+'.json',import.meta.url),{
        signal:controller.signal,cache:attempt||retry?'reload':'default'
      });
      if(!response.ok)throw Error('HTTP '+response.status);
      const list=await response.json();
      if(!Array.isArray(list)||!LEVELS.every(level=>list.some(m=>m.level===level.id&&(m.type||'movie')===type)))throw Error('Incomplete catalogue');
      state.movies=state.movies.filter(m=>(m.type||'movie')!==type).concat(list);
      catalogStatus.set(type,'ready');
      break;
    }catch{
      if(attempt)catalogStatus.set(type,'error');
    }finally{clearTimeout(timer);}
  }
  update();
}

initTheme();
bindUI();
renderCatalogRows();
requestAnimationFrame(initWinter);
const moviesReady=loadCatalogue('movies','movie');
loadCatalogue('series','tv');
moviesReady.then(()=>requestAnimationFrame(()=>setTimeout(()=>{
  if(MEDIA_PROXY_URL)fetch(MEDIA_PROXY_URL.replace(/\/$/,'')+'/warm',{signal:AbortSignal.timeout(13000)}).catch(()=>{});
},0)));
