import { loadBakedSubtitles } from '../services/baked-subtitles.js';
import { translateWord, cachedWord } from '../services/dictionary.js';
import { cueTranslation, prepareCueTranslations, storeCueTranslation } from '../services/cue-translations.js';
import { saveWord, canWatch } from '../services/account.js';
import { SelectMenu } from "../ui/select-menu.js";
import { formatPlaybackTime } from "../services/format.js";
import { loadSeason } from "../services/tmdb.js";
import { resolveVideoStreams, invalidateStreams, preparedPlaylistConfig } from "../services/streams.js";
import { loadSubtitlesForMovie, loadStreamSubtitles, pairDualSubtitles, translateSentence } from "../services/subtitles.js";

const ICONS = {
  play: `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>`,
  pause: `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`,
  volume: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
  muted: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>`
};

export class LernishPlayer {
  constructor() {
    this.overlay = document.getElementById("player-overlay");
    this.container = document.getElementById("player-container");
    this.video = document.getElementById("video-element");
    this.closeBtn = document.getElementById("player-close-btn");
    this.fullscreenBtn=document.getElementById("ctrl-fullscreen");
    this.titleEl = document.getElementById("player-movie-title");
    this.sourcesEl = document.getElementById("player-sources");
    this.statusEl = document.getElementById("player-status");

    this.subtitleBox = document.getElementById("subtitle-box");
    this.subtitleEnLine = document.getElementById("subtitle-en-line");
    this.popover = document.getElementById("word-popover");
    this.popoverWordEn = document.getElementById("popover-word-en");
    this.popoverWordRu = document.getElementById("popover-word-ru");
    this.popoverSentenceRu = document.getElementById("popover-sentence-ru");
    this.saveWordBtn = document.getElementById("save-word-btn");

    this.playBtn = document.getElementById("ctrl-play-btn");
    this.muteBtn = document.getElementById("ctrl-mute-btn");
    this.volumeSlider = document.getElementById("ctrl-volume");
    this.timeEl = document.getElementById("ctrl-time");
    this.timelineWrap = document.getElementById("timeline-wrap");
    this.timelineProgress = document.getElementById("timeline-progress");
    this.timelineBuffer = document.getElementById("timeline-buffer");
    this.seasonSelect = document.getElementById("season-select");
    this.episodeSelect = document.getElementById("episode-select");
    this.episodeSelectors = document.getElementById("episode-selectors");
    this.qualitySelect = document.getElementById("ctrl-quality");
    this.qualityPreference = "auto";
    this.speedSelect = document.getElementById("ctrl-speed");
    this.idleTimer = null;
    this.selectionToken = 0;
    this.subsToggleBtn = document.getElementById("ctrl-subs-toggle");
    this.selectMenus = [new SelectMenu(this.seasonSelect), new SelectMenu(this.episodeSelect), new SelectMenu(this.speedSelect, { upward:true }), new SelectMenu(this.qualitySelect, { upward:true })];
    document.addEventListener("lernish-menu-open", event => { for(const menu of this.selectMenus) if(menu !== event.detail) menu.close(false); });

    this.hls = null;
    this.cues = [];
    this.sources = [];
    this.activeSourceIndex = 0;
    this.activeCue = null;
    this.subtitlesEnabled = true;
    this.subtitleOffset = 0;
    this.activeWordEl = null;
    this.isTouchLocked = false;
    this.lookupToken = 0;
    this.openToken = 0;
    this.subtitleFrame = null;
    this.resumeAfterInspect = false;
    this.pendingSeek = null;
    this.loadController = null;
    this.startTimer = null;
    this.streamToken = 0;

    this.playBtn.innerHTML = ICONS.play;
    this.muteBtn.innerHTML = ICONS.volume;

    this.bindEvents();
  }

  bindEvents() {
    this.closeBtn.addEventListener("click", () => this.close());
    this.fullscreenBtn.addEventListener("click",()=>this.toggleFullscreen());

    this.video.addEventListener("click", () => {
      if(this.tapWokeControls) { this.tapWokeControls=false; return; }
      if (this.isTouchLocked) {
        this.resumeFromPopover();
      } else {
        this.togglePlay();
      }
    });

    this.playBtn.addEventListener("click", () => this.togglePlay());

    this.muteBtn.addEventListener("click", () => {
      this.video.muted = !this.video.muted;
      this.syncVolumeUI();
    });

    this.volumeSlider.addEventListener("input", () => {
      this.video.volume = Number(this.volumeSlider.value);
      this.video.muted = this.video.volume === 0;
      this.syncVolumeUI();
    });

    document.getElementById('save-word-btn').addEventListener('click', async e => {
      if(!this.activeCue || !this.activeWordEl)return;
      const button=e.currentTarget,token=this.lookupToken;button.disabled=true;
      try{const word=this.popoverWordEn.textContent,sentence=this.activeCue.en;const translation=cueTranslation(sentence)?.words[word.toLowerCase().replace(/[’‘]/g,"'")];if(!translation||/^(Перевод|нет сети)/i.test(translation))throw Error();await saveWord({word,translation,sentence});if(token===this.lookupToken){button.textContent='Saved';if(!matchMedia('(prefers-reduced-motion: reduce)').matches)button.animate?.([{opacity:.3},{opacity:1}],{duration:220,easing:'ease-out'});}}
      catch{if(token===this.lookupToken)button.textContent='Try again';}finally{button.disabled=false;}
    });
    this.qualitySelect.addEventListener('change', () => {
      this.qualityPreference=this.qualitySelect.value;
      if(this.hls)this.hls.currentLevel=this.qualityPreference==='auto'?-1:this.hls.levels.findIndex(l=>String(l.height)===this.qualityPreference);
      else if(this.currentStream){const u=new URL(this.currentStream.url,location.href);u.searchParams.delete('quality');if(this.qualityPreference!=='auto')u.searchParams.set('quality',this.qualityPreference);this.attachStream({...this.currentStream,url:u.href},this.video.currentTime);}
      this.wakeControls();
    });
    this.speedSelect.addEventListener("change", () => { this.video.playbackRate = Number(this.speedSelect.value); this.wakeControls(); });
    this.seasonSelect.addEventListener("change", () => this.selectSeason(Number(this.seasonSelect.value)));
    this.episodeSelect.addEventListener("change", () => this.loadMedia({ ...this.currentMovie, season:Number(this.seasonSelect.value), episode:Number(this.episodeSelect.value) }));
    for (const name of ["pointermove", "pointerdown", "focusin"]) this.container.addEventListener(name, (e) => {
      if(name === "pointerdown") this.tapWokeControls=e.pointerType!=="mouse" && this.container.classList.contains("controls-hidden");
      this.wakeControls();
    });
    const syncFullscreen=()=>{const active=document.fullscreenElement===this.container||document.webkitFullscreenElement===this.container;this.container.classList.toggle('is-fullscreen',active);this.fullscreenBtn.setAttribute('aria-pressed',String(active));this.fullscreenBtn.setAttribute('aria-label',active?'Выйти из полного экрана':'На весь экран');this.fullscreenBtn.title=active?'Выйти из полного экрана':'На весь экран';this.wakeControls();};
    document.addEventListener('fullscreenchange',syncFullscreen);document.addEventListener('webkitfullscreenchange',syncFullscreen);

    this.subsToggleBtn.addEventListener("click", () => {
      this.subtitlesEnabled = !this.subtitlesEnabled;
      this.subsToggleBtn.classList.toggle("active", this.subtitlesEnabled);
      if (!this.subtitlesEnabled) {
        this.subtitleBox.classList.add("hidden");
        this.activeCue = null;
        this.hidePopover();
      } else {
        this.syncSubtitleAt(this.video.currentTime);
      }
    });


    const previewSeek=e=>{const rect=this.timelineWrap.getBoundingClientRect();this.seekPreview=Math.max(0,Math.min(this.video.duration,(e.clientX-rect.left)/rect.width*this.video.duration));this.syncTimeUI()};
    this.timelineWrap.addEventListener('pointerdown',e=>{if(e.button!==0||!Number.isFinite(this.video.duration)||this.video.duration<=0)return;e.preventDefault();this.scrubbing=true;this.timelineWrap.setPointerCapture(e.pointerId);previewSeek(e);this.wakeControls()});
    this.timelineWrap.addEventListener('pointermove',e=>{if(this.scrubbing)previewSeek(e)});
    this.timelineWrap.addEventListener('pointerup',e=>{if(!this.scrubbing)return;previewSeek(e);const time=this.seekPreview;this.scrubbing=false;this.seekPreview=null;this.video.currentTime=time;this.syncTimeUI();this.syncSubtitleAt(time)});
    this.timelineWrap.addEventListener('pointercancel',()=>{this.scrubbing=false;this.seekPreview=null;this.syncTimeUI()});
    this.timelineWrap.addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();e.stopPropagation();if(e.key==='Home')this.video.currentTime=0;else if(e.key==='End'&&Number.isFinite(this.video.duration))this.video.currentTime=this.video.duration;else this.seekBy(e.key==='ArrowLeft'?-5:5);this.syncTimeUI()}});
    document.querySelectorAll('[data-sub-offset]').forEach(b=>b.onclick=()=>{this.subtitleOffset=b.dataset.subOffset==='reset'?0:this.subtitleOffset+Number(b.dataset.subOffset);this.subtitleOffset=Math.max(-120,Math.min(120,this.subtitleOffset));try{localStorage.setItem(this.offsetKey,String(this.subtitleOffset))}catch{}this.updateOffsetUI();this.syncSubtitleAt(this.video.currentTime)});

    this.video.addEventListener("play", () => {
      this.playBtn.innerHTML = ICONS.pause;
      this.startSubtitleClock();
      this.wakeControls();
    });

    this.video.addEventListener("pause", () => {
      clearTimeout(this.bufferTimer); this.bufferTimer=null;
      clearTimeout(this.stallRecoveryTimer);
      this.playBtn.innerHTML = ICONS.play;
      this.wakeControls();
      cancelAnimationFrame(this.subtitleFrame);
      this.subtitleFrame = null;
      this.syncSubtitleAt(this.video.currentTime);
    });

    this.video.addEventListener("waiting", () => {
      if (!this.video.getAttribute("src") && !this.hls) return;
      this.showStatus("Loading...");
      if(this.bufferTimer)return;
      const token = this.streamToken;
      // Reduce the next segment's bitrate without destroying already buffered data.
      if(this.hls && this.qualityPreference==='auto' && !this.video.seeking && this.hls.currentLevel>0) {
        this.hls.nextAutoLevel=Math.max(0,this.hls.currentLevel-1);
      }
      if (!this.video.paused) this.stallRecoveryTimer=setTimeout(()=>{
        if(token===this.streamToken&&!this.video.paused)this.hls?.startLoad(this.lastValidTime || -1);
      },10000);
      if (!this.video.paused) this.bufferTimer = setTimeout(() => {
        if(token === this.streamToken && !this.video.paused) this.failSource("Unable to resume playback. Please try again.");
      }, 35000);
    });

    this.video.addEventListener("playing", () => {
      this.syncSubtitleAt(this.video.currentTime);
      clearTimeout(this.bufferTimer); this.bufferTimer=null;
      clearTimeout(this.stallRecoveryTimer);
      clearTimeout(this.startTimer);
      this.hideStatus();
    });

    this.video.addEventListener("canplay", () => {
      this.restoreRecoveryTime();
      clearTimeout(this.startTimer);
      if (!this.video.paused) this.hideStatus();
    });

    this.video.addEventListener("loadedmetadata", () => {
      this.restoreRecoveryTime();
      this.syncTimeUI();
      if(this.usingProviderSubtitles && this.cues.at(-1)?.end>this.video.duration+15)this.usingProviderSubtitles=false;
      if (this.subCandidates?.length && !this.usingProviderSubtitles) {
        this.cues = this.pickBestSubTrack(this.subCandidates, this.video.duration);
        this.syncSubtitleAt(this.video.currentTime);
      }
    });

    this.video.addEventListener("timeupdate", () => {
      if(!this.video.seeking && this.video.currentTime>1)this.lastValidTime=this.video.currentTime;
      if(this.playingMovie && !canWatch(this.playingMovie.type)){this.detachStream();this.showStatus("Your viewing access has expired.");return;}
      this.syncTimeUI();
      this.syncSubtitleAt(this.video.currentTime);
    });

    this.video.addEventListener("seeking", () => {
      if(this.hls){this.hls.stopLoad();this.hls.startLoad(this.video.currentTime);}
      this.syncSubtitleAt(this.video.currentTime);
    });
    this.video.addEventListener("seeked", () => {this.lastValidTime=this.video.currentTime;this.translationIndex=null;this.syncSubtitleAt(this.video.currentTime)});

    this.video.addEventListener("progress", () => {
      if (!this.video.duration || !this.video.buffered.length) return;
      const end = this.video.buffered.end(this.video.buffered.length - 1);
      const pct = Math.min(100, (end / this.video.duration) * 100);
      this.timelineBuffer.style.width = `${pct}%`;
    });

    this.video.addEventListener("error", () => {
      if (this.video.getAttribute("src") || this.hls) this.failSource("Unable to load the video.");
    });

    const keepPopover=()=>clearTimeout(this.popoverLeaveTimer);
    const leavePopover=e=>{
      if(e.pointerType && e.pointerType!=='mouse')return;
      if(this.isTouchLocked || this.popover.contains(e.relatedTarget) || this.subtitleBox.contains(e.relatedTarget))return;
      keepPopover();this.popoverLeaveTimer=setTimeout(()=>{
        if(this.popover.matches(':hover')||this.subtitleBox.matches(':hover')||this.popover.querySelector(':focus-visible')||this.isTouchLocked)return;
        const resume=this.resumeAfterInspect;this.hidePopover();if(resume)this.video.play().catch(()=>{});
      },500);
    };
    this.subtitleBox.addEventListener('pointerenter',keepPopover);
    this.subtitleBox.addEventListener('pointerleave',leavePopover);
    this.popover.addEventListener('pointerenter',keepPopover);
    this.popover.addEventListener('mouseenter',keepPopover);
    this.subtitleBox.addEventListener('mouseenter',keepPopover);
    this.popover.addEventListener('pointerleave',leavePopover);
    this.popover.addEventListener('focusin',keepPopover);
    this.popover.addEventListener('focusout',leavePopover);

    document.addEventListener("keydown", (e) => {
      if (this.overlay.classList.contains("hidden")) return;
      if (e.target.closest("input, select, textarea, [contenteditable=true], [data-menu]")) return;
      if (e.key === "Escape") { this.close(); return; }
      const actions = {
        Space: () => this.togglePlay(),
        KeyC: () => this.subsToggleBtn.click(),
        KeyM: () => { this.video.muted = !this.video.muted; this.syncVolumeUI(); },
        ArrowLeft: () => this.seekBy(-5),
        ArrowRight: () => this.seekBy(5)
      };
      if(actions[e.code]) { e.preventDefault(); actions[e.code](); this.wakeControls(); }
    });
  }

  seekBy(delta) {
    if(Number.isFinite(this.video.duration)) this.video.currentTime = Math.max(0,Math.min(this.video.duration,this.video.currentTime+delta));
  }

  wakeControls() {
    clearTimeout(this.idleTimer);
    this.container.classList.remove("controls-hidden");
    if(!this.video.paused && !this.activeWordEl) {
      this.idleTimer = setTimeout(() => {
        if(!this.video.paused && !this.activeWordEl && !this.container.querySelector('[data-menu] [aria-expanded="true"]')) this.container.classList.add("controls-hidden");
      },3000);
    }
  }

  renderSources() {
    this.sourcesEl.replaceChildren();
    this.sourcesEl.classList.add("hidden");
  }

  async open(movie) {
    if(!canWatch(movie.type)){window.dispatchEvent(new Event("lernish-access-required"));return;}
    window.dispatchEvent(new CustomEvent("lernish-watch-open",{detail:movie}));
    ++this.openToken;
    ++this.selectionToken;
    this.loadController?.abort();
    this.seasonController?.abort();
    this.detachStream();
    this.resetSubtitles();
    this.currentMovie = movie;
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden","false");
    document.body.classList.add("no-scroll");
    this.overlay.scrollTop=0;
    this.wakeControls();
    this.episodeSelectors.classList.toggle("hidden",movie.type !== "tv");
    this.seasonSelect.replaceChildren();
    this.episodeSelect.replaceChildren();
    this.showStatus("Loading...");
    if(movie.type === "tv") {
      const seasons = (movie.seasons || []).filter(s=>s.season_number>0 && s.episode_count>0);
      for(const season of seasons) this.seasonSelect.add(new Option(`Season ${season.season_number}`,season.season_number));
      if(!seasons.length) { this.showStatus("Episodes are currently unavailable"); return; }
      await this.selectSeason(seasons[0].season_number);
    } else {
      await this.loadMedia(movie);
    }
  }

  async selectSeason(season) {
    const selection = ++this.selectionToken;
    ++this.openToken;
    this.loadController?.abort();
    this.seasonController?.abort();
    this.seasonController = new AbortController();
    this.detachStream();
    this.resetSubtitles();
    this.episodeSelect.replaceChildren();
    this.episodeSelect.disabled = true;
    this.showStatus("Loading...");
    try {
      const episodes = await loadSeason(this.currentMovie,season,{signal:this.seasonController.signal});
      if(selection !== this.selectionToken) return;
      for(const episode of episodes) this.episodeSelect.add(new Option(`${episode.episode_number}. ${episode.name}`,episode.episode_number));
      if(!episodes.length) {this.showStatus("Episodes are currently unavailable"); return;}
      this.episodes = episodes;
      this.episodeSelect.disabled = false;
      await this.loadMedia({...this.currentMovie,season,episode:episodes[0].episode_number});
    } catch { if(selection === this.selectionToken) this.showStatus("Unable to load episodes. Please try again."); }
  }

  async loadMedia(movie, refresh = false, startTime = 0) {
    this.refreshAttempted = refresh;
    if(movie.type === "tv") {
      const episode = this.episodes?.find(e=>e.episode_number===movie.episode);
      movie = {...movie,episodeTmdbId:episode?.id,seasonTmdbId:episode?.seasonTmdbId};
    }
    const token = ++this.openToken;
    this.loadController?.abort();
    this.loadController = new AbortController();
    const signal = this.loadController.signal;
    const sameMedia=this.playingMovie && this.playingMovie.tmdbId===movie.tmdbId && this.playingMovie.type===movie.type && this.playingMovie.season===movie.season && this.playingMovie.episode===movie.episode;
    const retainedCues=refresh&&sameMedia?this.cues:[];
    this.lastValidTime = startTime;
    this.playingMovie = movie;
    this.restoreSubtitleOffset(movie);
    if(!canWatch(movie.type)){this.detachStream();this.showStatus("Your viewing access has expired. Open your profile.");return;}
    this.detachStream();
    this.resetSubtitles();
    this.titleEl.textContent = movie.titleEn + (movie.type === "tv" ? ` · ${movie.season} season, ${movie.episode} episode` : "");
    this.sources = [];
    this.activeSourceIndex = 0;
    this.renderSources();
    this.showStatus("Loading...");
    this.usingProviderSubtitles=false;
    this.subCandidates=[];
    this.synchronizedTrack=null;
    if(retainedCues.length)this.cues=retainedCues;
    else loadSubtitlesForMovie(movie,{signal,onSynchronized:data=>{
      if(token!==this.openToken||signal.aborted)return;
      this.synchronizedTrack=data;
      const en=this.usingProviderSubtitles?this.cues.map(c=>({start:c.start,end:c.end,text:c.en})):data.en;
      this.cues=pairDualSubtitles(en,data.ru);this.subCandidates=[this.cues];this.syncSubtitleAt(this.video.currentTime);
    },onEnglish:cues=>{if(token===this.openToken&&(cues[0]?.baked||(!this.usingProviderSubtitles&&!this.synchronizedTrack))){this.cues=cues;this.syncSubtitleAt(this.video.currentTime)}}}).then(result=>{
      if(token !== this.openToken||(!result.baked&&this.synchronizedTrack)) return;
      this.subCandidates = result.candidates || (result.cues?.length ? [result.cues] : []);
      if(this.usingProviderSubtitles&&!result.baked)return;
      this.cues = this.pickBestSubTrack(this.subCandidates, this.video.duration);
      this.subsToggleBtn.title = result.source || "Subtitles";
      this.syncSubtitleAt(this.video.currentTime);
    });
    const result = await resolveVideoStreams(movie,{signal,refresh});
    if(token !== this.openToken) return;
    this.sources = result.sources || [];
    this.usedCachedSources = Boolean(result.cached) && !refresh;
    if(!this.sources.length) {this.showPlaybackError(result.error || "Video is currently unavailable"); return;}
    this.attachStream(this.sources[0], startTime);

  }

  attachStream(stream, startTime = 0) {
    this.detachStream();
    this.currentStream=stream;
    this.lastValidTime=startTime;
    this.recoveryTime=0;
    this.usingProviderSubtitles=false;
    if(this.subCandidates?.length)this.cues=this.pickBestSubTrack(this.subCandidates,this.video.duration);
    const captionToken=this.streamToken;
    loadBakedSubtitles(this.playingMovie,{signal:this.loadController?.signal}).then(baked=>{
      if(captionToken!==this.streamToken)return;
      if(baked){this.usingProviderSubtitles=false;this.subCandidates=[baked.cues];this.cues=baked.cues;this.syncSubtitleAt(this.video.currentTime);return;}
    if(stream.subtitles?.length)loadSubtitlesForMovie(this.playingMovie,{signal:this.loadController?.signal,preferStream:true,onSynchronized:data=>{
      if(captionToken!==this.streamToken)return;this.synchronizedTrack=data;
      const en=this.usingProviderSubtitles?this.cues.map(c=>({start:c.start,end:c.end,text:c.en})):data.en;
      this.cues=pairDualSubtitles(en,data.ru);this.syncSubtitleAt(this.video.currentTime);
    }}).catch(()=>{});

    loadStreamSubtitles(stream.subtitles,{signal:this.loadController?.signal}).then(cues=>{
      if(captionToken!==this.streamToken||!cues.length)return;
      if(Number.isFinite(this.video.duration)&&cues.at(-1).end>this.video.duration+15)return;
      this.usingProviderSubtitles=true;this.cues=this.synchronizedTrack?pairDualSubtitles(cues.map(c=>({start:c.start,end:c.end,text:c.en})),this.synchronizedTrack.ru):cues;this.syncSubtitleAt(this.video.currentTime);
    });
    });
    this.setQualities([]);
    this.activeCue = null;
    this.subtitleBox.classList.add("hidden");
    this.hidePopover();
    const streamToken = this.streamToken;
    this.showStatus("Loading...");
    this.startTimer = setTimeout(() => this.failSource("Video is taking too long to load. Please try again later."), 35000);

    if (stream.type === "hls" && window.Hls && window.Hls.isSupported()) {
      this.hls = new window.Hls({
        ...preparedPlaylistConfig(window.Hls,stream.url),
        enableWorker: true,
        startLevel: -1,
        abrEwmaDefaultEstimate: 350000,
        startFragPrefetch: true,
        startPosition: startTime,
        maxBufferLength: 12,
        maxMaxBufferLength: 24,
        maxBufferSize: 80 * 1000 * 1000,
        backBufferLength: 15,
        capLevelToPlayerSize: true,
        abrBandWidthFactor: 0.75,
        abrBandWidthUpFactor: 0.6,
        fragLoadingTimeOut: 12000,
        fragLoadingMaxRetry: 6,
        fragLoadingRetryDelay: 400,
        manifestLoadingTimeOut: 12000,
        manifestLoadingMaxRetry: 3,
        levelLoadingTimeOut: 12000,
        levelLoadingMaxRetry: 3
      });
      this.hls.loadSource(stream.url);
      this.hls.attachMedia(this.video);
      this.video.playbackRate = Number(this.speedSelect.value);
      this.hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if(streamToken !== this.streamToken)return;
        this.setQualities(this.hls.levels.map(l=>l.height));
        if(this.qualityPreference!=="auto")this.hls.currentLevel=this.hls.levels.findIndex(l=>String(l.height)===this.qualityPreference);
        if (startTime > 0) this.video.currentTime = startTime;
        this.playAttachedStream(streamToken);
      });
      let networkRetries = 0;
      this.hls.on(window.Hls.Events.ERROR, (_, data) => {
        if (streamToken !== this.streamToken || !data) return;
        if(data.type===window.Hls.ErrorTypes.NETWORK_ERROR&&this.qualityPreference!=='auto'){
          this.qualityPreference='auto';this.hls.currentLevel=-1;this.setQualities(this.hls.levels.map(l=>l.height));
          this.hls.startLoad(this.video.currentTime||this.lastValidTime||-1);return;
        }
        if(!data.fatal)return;
        if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 2) {
          networkRetries++;
          this.hls.startLoad(this.lastValidTime || -1);
          return;
        }
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && networkRetries < 2) {
          networkRetries++;
          this.recoveryTime=this.lastValidTime || 0;
          this.hls.recoverMediaError();
          this.restoreRecoveryTime();
          return;
        }
        this.failSource("Unable to load the video.");
      });
    } else {
      if (startTime > 0) {
        this.pendingSeek = () => { this.video.currentTime = startTime; this.pendingSeek = null; };
        this.video.addEventListener("loadedmetadata", this.pendingSeek, { once: true });
      }
      if(stream.type==='hls' && ['/proxy','/api/proxy'].includes(new URL(stream.url,location.href).pathname)) {
        const master=new URL(stream.url,location.href);master.searchParams.delete('quality');
        fetch(master,{signal:this.loadController?.signal}).then(r=>r.text()).then(t=>{if(streamToken===this.streamToken)this.setQualities([...t.matchAll(/RESOLUTION=\d+x(\d+)/g)].map(m=>Number(m[1])))}).catch(()=>{});
      }
      this.video.src = stream.url;
      this.video.playbackRate = Number(this.speedSelect.value);
      this.video.load();
      this.playAttachedStream(streamToken);
    }
  }

  setQualities(heights) {
    const unique=[...new Set(heights.filter(h=>h>0))].sort((a,b)=>b-a);
    this.qualitySelect.replaceChildren(new Option('Auto','auto'));
    for(const h of unique)this.qualitySelect.add(new Option(`${h}p`,String(h)));
    this.qualitySelect.value=unique.some(h=>String(h)===this.qualityPreference)?this.qualityPreference:'auto';
    this.qualitySelect.disabled=!unique.length;
  }

  playAttachedStream(token) {
    this.video.play().catch((error) => {
      if (token !== this.streamToken || error.name === "AbortError") return;
      if (error.name === "NotAllowedError") {
        this.showStatus("Press ▶ to start playback.");
      } else {
        this.failSource("Unable to play the video.");
      }
    });
  }

  failSource(message) {
    const resumeAt = this.video.currentTime || this.lastValidTime || 0;
    this.detachStream();
    if (this.activeSourceIndex + 1 < this.sources.length) {
      this.activeSourceIndex++;
      this.renderSources();
      this.attachStream(this.sources[this.activeSourceIndex], resumeAt);
    } else if(!this.refreshAttempted) {
      this.usedCachedSources = false;
      invalidateStreams(this.playingMovie);
      this.loadMedia(this.playingMovie,true,resumeAt);
    } else {
      this.showPlaybackError(message);
    }
  }

  restoreRecoveryTime(){
    if(!this.recoveryTime)return;
    if(this.video.currentTime<1 && !this.video.seeking){
      try{this.video.currentTime=this.recoveryTime;}catch{return;}
    }
    if(this.video.readyState>0)this.recoveryTime=0;
  }

  destroyHls() {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
  }

  detachStream() {
    ++this.streamToken;
    this.scrubbing=false;this.seekPreview=null;
    clearTimeout(this.bufferTimer); this.bufferTimer=null;
      clearTimeout(this.stallRecoveryTimer);
    clearTimeout(this.startTimer);
    this.video.pause();
    cancelAnimationFrame(this.subtitleFrame);
    this.subtitleFrame = null;
    this.destroyHls();
    if (this.pendingSeek) this.video.removeEventListener("loadedmetadata", this.pendingSeek);
    this.pendingSeek = null;
    this.video.removeAttribute("src");
    this.video.load();
  }

  startSubtitleClock() {
    cancelAnimationFrame(this.subtitleFrame);
    const tick = () => {
      this.syncSubtitleAt(this.video.currentTime);
      const now=performance.now();
      if(!this.lastTimePaint || now-this.lastTimePaint>=100){this.syncTimeUI();this.lastTimePaint=now;}
      if (!this.video.paused && !this.video.ended) this.subtitleFrame = requestAnimationFrame(tick);
    };
    tick();
  }

  close() {
    this.translationController?.abort();
    for(const menu of this.selectMenus) menu.close(false);
    ++this.openToken;
    ++this.selectionToken;
    clearTimeout(this.idleTimer);
    this.seasonController?.abort();
    this.loadController?.abort();
    this.detachStream();
    this.resetSubtitles();

    if(document.fullscreenElement===this.container||document.webkitFullscreenElement===this.container)this.toggleFullscreen();

    this.overlay.classList.add("hidden");
    this.overlay.setAttribute("aria-hidden", "true");
    document.body.classList.remove("no-scroll");
  }

  togglePlay() {
    if (!this.video.getAttribute("src") && !this.hls) return;
    if (this.video.paused) {
      this.hidePopover();
      this.isTouchLocked = false;
      this.video.play().catch(() => {});
    } else {
      this.video.pause();
    }
  }

  toggleFullscreen() {
    const active=document.fullscreenElement||document.webkitFullscreenElement;
    if(active){const exit=document.exitFullscreen||document.webkitExitFullscreen;Promise.resolve(exit?.call(document)).catch(()=>{});}
    else{const enter=this.container.requestFullscreen||this.container.webkitRequestFullscreen;
      if(enter)Promise.resolve(enter.call(this.container)).catch(()=>{});
      else this.video.webkitEnterFullscreen?.();
    }
  }

  syncVolumeUI() {
    const muted = this.video.muted || this.video.volume === 0;
    this.muteBtn.innerHTML = muted ? ICONS.muted : ICONS.volume;
    if (!muted) {
      this.volumeSlider.value = String(this.video.volume);
    }
  }

  restoreSubtitleOffset(movie){
    this.offsetKey=`lernish:offset:${movie.type||'movie'}:${movie.tmdbId}`;
    this.subtitleOffset=0;
    try{
      let stored=localStorage.getItem(this.offsetKey);
      if(stored===null){
        const legacy=`${this.offsetKey}:${movie.season||0}:${movie.episode||0}`;
        stored=localStorage.getItem(legacy);
        if(stored!==null)localStorage.setItem(this.offsetKey,stored);
      }
      const value=Number(stored);
      this.subtitleOffset=Number.isFinite(value)?Math.max(-120,Math.min(120,value)):0;
    }catch{}
    this.updateOffsetUI();
  }

  updateOffsetUI(){const label=document.getElementById('sub-offset-value');if(label)label.textContent=`${this.subtitleOffset>0?'+':''}${this.subtitleOffset.toFixed(1)} s`}

  syncTimeUI() {
    const cur = this.scrubbing ? this.seekPreview : this.video.currentTime || 0;
    const dur = this.video.duration || 0;
    this.timeEl.textContent = `${formatPlaybackTime(cur)} / ${formatPlaybackTime(dur)}`;
    this.timelineWrap.setAttribute("aria-valuemax",String(dur));
    this.timelineWrap.setAttribute("aria-valuenow",String(cur));
    this.timelineWrap.setAttribute("aria-valuetext",this.timeEl.textContent);
    const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
    this.timelineProgress.style.width = `${pct}%`;
  }

  pickBestSubTrack(candidates, duration) {
    if (!candidates?.length) return [];
    if (!Number.isFinite(duration) || duration <= 60 || candidates.length === 1) return candidates[0];
    let best = candidates[0], bestScore = Infinity;
    for (const track of candidates) {
      const lastEnd = track[track.length - 1]?.end || 0;
      if (!lastEnd || lastEnd > duration + 15) continue;
      const gap = Math.abs(duration - lastEnd);
      if (gap < bestScore) { bestScore = gap; best = track; }
    }
    return best;
  }

  resetSubtitles() {
    this.cues = [];
    this.activeCue = null;
    this.isTouchLocked = false;
    this.subtitleEnLine.innerHTML = "";
    this.subtitleBox.classList.add("hidden");
    this.hidePopover();
  }

  syncSubtitleAt(videoTime) {
    const translationIndex=this.cues.findIndex(c=>c.end>=videoTime-this.subtitleOffset);
    if(!this.video.seeking&&this.cues.length&&(this.translationTrack!==this.cues||this.translationIndex==null)){
      const reset=this.translationTrack!==this.cues||this.translationIndex==null||Math.abs(translationIndex-this.translationIndex)>10;
      this.translationIndex=translationIndex;
      this.translationTrack=this.cues;if(reset){this.translationController?.abort();this.translationController=new AbortController();}
      const track=this.cues;
      prepareCueTranslations(track,{mediaKey:`${this.playingMovie?.type||'movie'}:${this.playingMovie?.tmdbId}:${this.playingMovie?.season||0}:${this.playingMovie?.episode||0}`,getCurrentTime:()=>this.video.currentTime-this.subtitleOffset,type:this.playingMovie?.type||'movie',signal:AbortSignal.any([this.translationController.signal,...(this.loadController?[this.loadController.signal]:[])]),onUpdate:()=>{
        if(this.cues!==track)return;
        for(const cue of track){if(cue.baked)continue;const pack=cueTranslation(cue.en);if(pack)cue.ru=pack.ru;}
        if(this.activeWordEl&&this.activeCue)this.showPreparedTranslation(this.popoverWordEn.textContent,this.activeCue);
      }}).catch(()=>{});
    }

    if (!this.subtitlesEnabled || !this.cues.length) {
      this.activeCue = null;
      this.hidePopover();
      this.subtitleBox.classList.add("hidden");
      return;
    }

    const effectiveTime = videoTime - this.subtitleOffset;
    const cue =
      this.cues.find((item) => effectiveTime >= item.start && effectiveTime <= item.end) || null;

    const sameCue=cue && this.activeCue && cue.en===this.activeCue.en && cue.start===this.activeCue.start && cue.end===this.activeCue.end;
    if (cue === this.activeCue || sameCue) {
      if(sameCue && cue.ru)this.activeCue.ru=cue.ru;

      this.subtitleBox.classList.toggle("hidden", !cue);
      return;
    }

    this.wordPrefetchController?.abort();
    this.activeCue = cue;
    this.hidePopover();

    // Во время немых начальных титров или пауз между репликами блок полностью скрыт
    if (!cue) {
      this.subtitleBox.classList.add("hidden");
      this.subtitleEnLine.innerHTML = "";
      return;
    }

    this.renderCueWords(cue);
    this.subtitleBox.classList.remove("hidden");

  }

  renderCueWords(cue) {
    this.subtitleEnLine.innerHTML = "";
    const tokens = cue.en.replace(/[’‘]/g,"'").split(/(\s+)/);

    for (const token of tokens) {
      if (!token) continue;
      if (/^\s+$/.test(token)) {
        this.subtitleEnLine.appendChild(document.createTextNode(token));
        continue;
      }

      const match = token.match(/^([^A-Za-z']*)([A-Za-z']+(?:'[A-Za-z]+)?)([^A-Za-z']*)$/);
      if (!match) {
        this.subtitleEnLine.appendChild(document.createTextNode(token));
        continue;
      }

      const [, prefix, word, suffix] = match;
      if (prefix) {
        this.subtitleEnLine.appendChild(document.createTextNode(prefix));
      }

      const span = document.createElement("span");
      span.className = "sub-word";
      span.textContent = word;
      span.dataset.word = word;

      const inspect=()=>{
        clearTimeout(this.popoverLeaveTimer);
        if(this.activeWordEl===span&&!this.popover.classList.contains('hidden'))return;
        this.isTouchLocked=false;
        this.handleWordInspect(span,word,cue,false);
      };
      span.addEventListener('pointerenter',inspect);
      span.addEventListener('mouseenter',inspect);

      span.addEventListener("click", (e) => {
        e.stopPropagation();
        const isTouchLike = window.matchMedia("(pointer: coarse)").matches || this.isTouchLocked;
        if (isTouchLike || e.pointerType !== "mouse") {
          this.isTouchLocked = true;
          this.handleWordInspect(span, word, cue, true);
        }
      });

      this.subtitleEnLine.appendChild(span);

      if (suffix) {
        this.subtitleEnLine.appendChild(document.createTextNode(suffix));
      }
    }
  }

  async handleWordInspect(wordEl, word, cue, showContinueBtn) {
    clearTimeout(this.popoverLeaveTimer);
    if (!this.activeWordEl) this.resumeAfterInspect = !this.video.paused;
    this.video.pause();

    if (this.activeWordEl) {
      this.activeWordEl.classList.remove("active");
    }
    this.activeWordEl = wordEl;
    wordEl.classList.add("active");

    this.saveWordBtn.textContent="Save word";
    this.popoverWordEn.textContent = word;
    this.showPreparedTranslation(word,cue);
    this.wakeControls();this.popover.classList.remove('hidden');this.positionPopover(wordEl);
    const token=++this.lookupToken;
    if(cue.baked)return;
    this.wordController?.abort();this.wordController=new AbortController();
    const signal=this.wordController.signal,pack=cueTranslation(cue.en);
    const normalized=word.toLowerCase().replace(/[’‘]/g,"'");
    if(pack?.words[normalized]&&pack.ru)return;
    const [wordResult,sentenceResult]=await Promise.allSettled([
      pack?.words[normalized]||translateWord(word,{sentence:cue.en,signal}),
      pack?.ru||translateSentence(cue.en,{signal})
    ]);
    if(signal.aborted||token!==this.lookupToken||this.activeCue!==cue)return;
    const ru=sentenceResult.status==='fulfilled'?sentenceResult.value:'',meaning=wordResult.status==='fulfilled'?wordResult.value:'';
    storeCueTranslation({en:cue.en,ru,words:meaning?{[normalized]:meaning}:{}});
    this.popoverWordRu.textContent=meaning||'Translation unavailable. Tap the word to retry.';
    this.popoverSentenceRu.textContent=ru||cue.ru||'Translation unavailable. Please try again.';
  }

  showPreparedTranslation(word,cue){
    const pack=cue.baked?{ru:cue.ru,words:Object.fromEntries(Object.entries(cue.words).map(([w,v])=>[w,v.ru]))}:cueTranslation(cue.en);
    this.popoverWordRu.textContent=pack?.words[word.toLowerCase().replace(/[’‘]/g,"'")]||cachedWord(word,cue.en)||'Translating…';
    this.popoverSentenceRu.textContent=pack?.ru||cue.ru||'Translating…';
  }

  positionPopover(wordEl) {
    const boxRect = this.subtitleBox.getBoundingClientRect();
    const wordRect = wordEl.getBoundingClientRect();
    const centerLeft = wordRect.left - boxRect.left + wordRect.width / 2;

    const popWidth = this.popover.offsetWidth || 240;
    const minLeft = popWidth / 2 + 8;
    const maxLeft = Math.max(minLeft, boxRect.width - popWidth / 2 - 8);
    const clampedLeft = Math.min(maxLeft, Math.max(minLeft, centerLeft));

    this.popover.style.left = `${clampedLeft}px`;
  }

  hidePopover() {
    clearTimeout(this.popoverLeaveTimer);
    this.wordController?.abort();
    ++this.lookupToken;
    this.isTouchLocked = false;
    this.resumeAfterInspect = false;
    this.popover.classList.add("hidden");
    if (this.activeWordEl) {
      this.activeWordEl.classList.remove("active");
      this.activeWordEl = null;
    }
  }

  resumeFromPopover() {
    this.isTouchLocked = false;
    this.hidePopover();
    this.video.play().catch(() => {});
    this.wakeControls();
  }

  showPlaybackError(text) {
    this.showStatus(text);
    const retry = document.createElement('button');
    retry.type = 'button'; retry.className = 'playback-retry'; retry.textContent = 'Retry';
    retry.addEventListener('click', () => this.loadMedia(this.playingMovie, true, this.lastValidTime || 0));
    this.statusEl.append(retry);
  }

  showStatus(text) {
    this.statusEl.textContent = text;
    this.statusEl.classList.remove("hidden");
  }

  hideStatus() {
    this.statusEl.classList.add("hidden");
  }
}
