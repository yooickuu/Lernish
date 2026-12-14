import { monitorDialogue } from './dialogue-sync.js';
import { translateWord, cachedWord, wordPattern, wordKey, lookupLocalWord } from '../services/dictionary.js';
import { cueTranslation, prepareCueTranslations, storeCueTranslation } from '../services/cue-translations.js';
import { account, saveWord, canWatch, recordViewing } from '../services/account.js';
import { SelectMenu } from "../ui/select-menu.js";
import { formatPlaybackTime } from "../services/format.js";
import { loadSeason } from "../services/tmdb.js";
import { resolveVideoStreams, providers, streamKey } from "../services/streams.js";
import { loadSubtitlesForMovie, cleanSubtitleLine, translateSentence, cachedSentence } from "../services/subtitles.js";

let hlsLibrary;
function loadHls(){
  if(window.Hls)return Promise.resolve();
  if(!hlsLibrary)hlsLibrary=new Promise(resolve=>{
    const script=document.createElement('script');
    script.src=document.getElementById('hls-library').href;
    script.onload=resolve;
    script.onerror=()=>{hlsLibrary=null;resolve();};
    document.head.append(script);
  });
  return hlsLibrary;
}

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
    this.subtitleRuLine = document.getElementById("subtitle-ru-line");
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
      try{const word=this.popoverWordEn.textContent,sentence=this.activeCue.en;const translation=cueTranslation(sentence)?.words[wordKey(word)];if(!translation||/^(Перевод|нет сети)/i.test(translation))throw Error();await saveWord({word,translation,sentence});if(token===this.lookupToken){button.textContent='Saved';if(!matchMedia('(prefers-reduced-motion: reduce)').matches)button.animate?.([{opacity:.3},{opacity:1}],{duration:220,easing:'ease-out'});}}
      catch{if(token===this.lookupToken)button.textContent='Try again';}finally{button.disabled=false;}
    });
    this.qualitySelect.addEventListener('change', () => {
      this.qualityPreference=this.qualitySelect.value;
      if(this.hls)this.hls.nextLevel=this.qualityPreference==='auto'?-1:this.hls.levels.findIndex(l=>String(l.height)===this.qualityPreference);
      else if(this.currentStream){const u=new URL(this.currentStream.url,location.href);u.searchParams.delete('quality');if(this.qualityPreference!=='auto')u.searchParams.set('quality',this.qualityPreference);this.attachStream({...this.currentStream,url:u.href},this.video.currentTime);}
      this.wakeControls();
    });
    this.speedSelect.addEventListener("change", () => { this.video.defaultPlaybackRate = this.video.playbackRate = Number(this.speedSelect.value); this.wakeControls(); });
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
    document.querySelectorAll('[data-sub-offset]').forEach(b=>b.onclick=()=>{this.manualSync=true;this.dialogueShift=0;this.subtitleOffset=b.dataset.subOffset==='reset'?0:this.subtitleOffset+Number(b.dataset.subOffset);this.subtitleOffset=Math.max(-120,Math.min(120,this.subtitleOffset));try{localStorage.setItem(this.offsetKey,String(this.subtitleOffset))}catch{}this.updateOffsetUI();this.syncSubtitleAt(this.video.currentTime)});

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

    const watchStall=()=>{
      if (!this.video.getAttribute("src") && !this.hls) return;
      this.showStatus("Loading...");
      if(this.bufferTimer)return;
      const token = this.streamToken;
      // Reduce the next segment's bitrate without destroying already buffered data.
      if(this.hls && this.qualityPreference==='auto' && !this.video.seeking && this.hls.currentLevel>0) {
        this.hls.nextAutoLevel=Math.max(0,this.hls.currentLevel-1);
      }
      if (!this.video.paused) this.stallRecoveryTimer=setTimeout(()=>{
        if(token===this.streamToken&&!this.video.paused)this.hls?.startLoad(this.video.currentTime,true);
      },10000);
      if (!this.video.paused) this.bufferTimer = setTimeout(() => {
        if(token === this.streamToken && !this.video.paused) this.failSource("Unable to resume playback. Please try again.");
      }, 35000);
    };
    this.video.addEventListener("waiting",watchStall);

    this.video.addEventListener("playing", () => {
      if(this.video.paused||this.video.readyState<2)return;
      if(this.recordedMovie!==this.playingMovie){
        this.recordedMovie=this.playingMovie;
        recordViewing(this.playingMovie);
      }
      this.syncSubtitleAt(this.video.currentTime);
      clearTimeout(this.bufferTimer); this.bufferTimer=null;
      clearTimeout(this.stallRecoveryTimer);
      clearTimeout(this.startTimer);
      this.startDeadline=0;
      this.hideStatus();
    });

    this.video.addEventListener("canplay", () => {
      if(this.video.readyState<3)return;
      clearTimeout(this.bufferTimer);this.bufferTimer=null;
      clearTimeout(this.stallRecoveryTimer);
      this.restoreRecoveryTime();
      clearTimeout(this.startTimer);
      this.startDeadline=0;
      if (!this.video.paused) this.hideStatus();
    });

    this.video.addEventListener("loadedmetadata", () => {
      this.restoreRecoveryTime();
      this.syncTimeUI();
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
      // Old recovery callbacks must not restart a previous seek or fail the new source.
      clearTimeout(this.bufferTimer);this.bufferTimer=null;
      clearTimeout(this.stallRecoveryTimer);
      this.recoveryTime=0;
      this.lastValidTime=this.video.currentTime;
      // hls.js aborts out-of-range fragments on seeking. A hard restart on every
      // seek loses buffered audio and can jump back to the previous startPosition.
      clearTimeout(this.seekRecovery);
      // Keep the current request alive on buffered seeks.
      const {buffered,currentTime}=this.video;
      let ready=false;
      for(let i=0;i<buffered.length;i++){
        if(buffered.start(i)<=currentTime && currentTime<buffered.end(i)){ready=true;break;}
      }
      if(!ready&&this.hls?.levels.length){
        const hls=this.hls;
        if(this.qualityPreference==='auto')hls.nextAutoLevel=0;
        this.seekRecovery=setTimeout(()=>{
          if(this.hls!==hls||!this.video.seeking||this.video.readyState>=3)return;
          const stats=hls.inFlightFragments?.main?.frag?.stats;
          if(stats?.loaded&&!stats.aborted)return;
          hls.stopLoad();
          hls.startLoad(this.video.currentTime,true);
        },2500);
        if(!this.video.paused&&this.video.readyState<3)watchStall();
      }
      this.syncSubtitleAt(this.video.currentTime);
    });
    this.video.addEventListener("seeked", () => {clearTimeout(this.seekRecovery);this.lastValidTime=this.video.currentTime;this.translationIndex=null;this.syncSubtitleAt(this.video.currentTime)});

    this.video.addEventListener("progress", () => {
      if (!this.video.duration || !this.video.buffered.length) return;
      const end = this.video.buffered.end(this.video.buffered.length - 1);
      const pct = Math.min(100, (end / this.video.duration) * 100);
      this.timelineBuffer.style.width = `${pct}%`;
    });

    this.video.addEventListener("error", () => {
      if (this.video.error && this.currentStream && (this.video.getAttribute("src") || this.hls)) this.failSource("Unable to load the video.");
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

  // Resolve links only while an authorized viewer considers this title. Never cache playlists.
  prepare(movie) {
    loadHls();
    const first=movie.seasons?.find(s=>s.season_number>0&&s.episode_count>0);
    if(movie.type==='tv'&&!first)return;
    const target=movie.type==='tv'?{...movie,season:first.season_number,episode:1}:movie;
    const key=streamKey(target),uid=account.user?.uid;
    if(this.prepared?.key===key&&this.prepared.uid===uid)return;
    this.prepared?.controller.abort();
    const controller=new AbortController();
    const tasks=new Map(providers.map(provider=>[provider,resolveVideoStreams(target,{provider,signal:controller.signal})]));
    const timer=setTimeout(()=>controller.abort(),30000);
    controller.signal.addEventListener('abort',()=>{
      clearTimeout(timer);
      if(this.prepared?.controller===controller)this.prepared=null;
    },{once:true});
    this.prepared={uid,key,tasks,controller,timer};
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

  async loadMedia(movie, startTime = 0, refresh = false) {

    if(movie.type === "tv") {
      const episode = this.episodes?.find(e=>e.episode_number===movie.episode);
      movie = {...movie,runtimeMinutes:episode?.runtime||movie.runtimeMinutes,episodeTmdbId:episode?.id,seasonTmdbId:episode?.seasonTmdbId};
    }
    const token = ++this.openToken;
    this.loadController?.abort();
    this.loadController = new AbortController();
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
    // All resolvers share the same startup window. Retain late results for failover.
    loadHls();
    this.startDeadline=performance.now()+28000;
    const signal=this.loadController.signal;
    const warm=this.prepared;
    this.prepared=null;
    const reuse=!refresh&&warm?.key===streamKey(movie)&&warm.uid===account.user?.uid;
    if(reuse){
      clearTimeout(warm.timer);
      signal.addEventListener('abort',()=>warm.controller.abort(),{once:true});
    }else warm?.controller.abort();
    this.pendingProviders=new Map(providers.map(provider=>{
      const resolve=()=>resolveVideoStreams(movie,{signal,provider,refresh});
      const task=reuse?warm.tasks.get(provider).then(rows=>rows.length||signal.aborted?rows:resolve()):resolve();
      return [provider,task.then(sources=>({provider,sources}))];
    }));
    this.providerIndex=0;
    return this.nextProvider(startTime,token);
  }

  async nextProvider(startTime,token=this.openToken) {
    const signal=this.loadController.signal;
    this.showStatus('Loading...');
    while(this.providerIndex<providers.length){
      const pending=this.pendingProviders;
      let result=await Promise.race(pending.values());
      // Both requests are already running. Prefer the measured leader only on close finishes.
      const leader=pending.get(providers[0]);
      if(result.sources.length&&leader&&result.provider!==providers[0]){
        const preferred=await Promise.race([leader,new Promise(resolve=>setTimeout(resolve,120))]);
        if(preferred?.sources.length)result=preferred;
      }
      const {provider,sources}=result;
      if(token!==this.openToken||signal.aborted)return;
      this.pendingProviders.delete(provider);
      this.providerIndex++;
      if(!canWatch(this.playingMovie.type)){this.showStatus('Your viewing access has expired.');return;}
      if(!sources.length)continue;
      this.sources=sources;
      this.activeSourceIndex=0;
      this.attachStream(sources[0],startTime);
      return;
    }
    this.showPlaybackError('No video source responded. Please try again.');
  }

  async loadCaptions(stream,signal) {
    const movie=this.playingMovie;
    // Prefer the actual cut's runtime when metadata is already available.
    const duration=this.video.duration;
    const source=Number.isFinite(duration)&&duration>60?{...movie,runtimeMinutes:duration/60}:movie;
    const result=await loadSubtitlesForMovie(source,{signal,tracks:stream.subtitles});
    if(signal.aborted||this.embeddedTrack||!result.cues?.length)return;
    this.subCandidates=[result.cues];
    this.cues=this.pickBestSubTrack(this.subCandidates,this.video.duration);
    this.syncSubtitleAt(this.video.currentTime);
  }

  useEmbedded(track) {
    if(this.embeddedTrack&&this.embeddedTrack!==track)return;
    const cues=Array.from(track.cues||[],c=>({
      start:c.startTime,end:c.endTime,en:cleanSubtitleLine(c.text||''),ru:''
    })).filter(c=>c.en&&c.end>c.start);
    if(!cues.length)return;
    if(this.embeddedTrack===track){
      this.cues.splice(0,this.cues.length,...cues);
      // More embedded cues extend the lookahead without cancelling current translations.
      this.extendingTrack=true;
    }else{
      this.embeddedTrack=track;
      this.usingProviderSubtitles=true;
      this.cues=cues;
    }
    this.syncSubtitleAt(this.video.currentTime);
  }

  attachStream(stream, startTime = 0) {
    this.detachStream();
    this.currentStream=stream;
    this.dialogueShift=0;
    this.manualSync=false;
    this.lastValidTime=startTime;
    this.recoveryTime=0;
    this.usingProviderSubtitles=false;
    this.embeddedTrack=null;
    this.selectedTextTrack=null;
    this.subCandidates=[];
    this.resetSubtitles();
    this.sourceController=new AbortController();
    const {signal}=this.sourceController;
    this.video.addEventListener('playing',()=>monitorDialogue(this,signal),{once:true,signal});
    // A slow manifest or silent intro must not trigger a paid subtitle lookup.
    let captionsStarted=false;
    const fallback=()=>{
      if(captionsStarted||signal.aborted||this.embeddedTrack)return;
      captionsStarted=true;
      this.loadCaptions(stream,signal).catch(()=>{});
    };
    if(stream.type!=='hls')queueMicrotask(fallback);
    const english=t=>/^(en|eng|english)([- (]|$)/i.test(t.language||t.lang||t.label||t.name||'');
    // Hidden native tracks retain the browser's HLS timestamp mapping.
    this.video.textTracks?.addEventListener('addtrack',({track})=>{
      if(!['subtitles','captions'].includes(track.kind))return;
      if(!english(track)||this.selectedTextTrack){track.mode='disabled';return;}
      this.selectedTextTrack=track;
      track.mode='hidden';
      const update=()=>{
        if(!signal.aborted&&track.cues?.length&&
          (track!==this.embeddedTrack||this.lastEmbeddedCue!==track.cues[track.cues.length-1])){
          this.lastEmbeddedCue=track.cues[track.cues.length-1];
          this.useEmbedded(track);
        }
      };
      track.addEventListener('cuechange',update,{signal});
      update();
    },{signal});
    this.setQualities([]);
    const streamToken = this.streamToken;
    this.showStatus("Loading...");
    this.startTimer=setTimeout(()=>{
      if(!signal.aborted)this.failSource('Video source timed out. Please try again.');
    },Math.min(12000,this.startDeadline?Math.max(0,this.startDeadline-performance.now()):12000));

    const start=()=>{
      if(signal.aborted)return;
      try{this.startSource(stream,startTime,streamToken,signal,english,fallback);}
      catch{if(!signal.aborted)this.failSource('Unable to open this video source.');}
    };
    if(stream.type==='hls'&&!window.Hls&&!this.video.canPlayType('application/vnd.apple.mpegurl'))loadHls().then(start);
    else start();
  }

  startSource(stream,startTime,streamToken,signal,english,fallback) {
    if (stream.type === "hls" && window.Hls && window.Hls.isSupported()) {
      this.hls = new window.Hls({
        renderTextTracksNatively: false,
        enableWorker: true,
        startLevel: -1,
        abrEwmaDefaultEstimate: 350000,
        startFragPrefetch: true,
        startPosition: startTime,
        maxBufferLength: 25,
        maxMaxBufferLength: 45,
        maxBufferSize: 80 * 1000 * 1000,
        backBufferLength: 40,
        maxBufferHole: 0.15,
        ...(this.playingMovie.type!=='tv'&&Number(this.playingMovie.tmdbId)===12
          ? {videoPreference:{allowedVideoRanges:['SDR'],preferHDR:false}} : {}),
        capLevelToPlayerSize: true,
        abrBandWidthFactor: 0.75,
        abrBandWidthUpFactor: 0.6,
        fragLoadingTimeOut: 12000,
        fragLoadingMaxRetry: 3,
        fragLoadingRetryDelay: 400,
        manifestLoadingTimeOut: this.sources.length>1?6500:12000,
        manifestLoadingMaxRetry: 0,
        levelLoadingTimeOut: 12000,
        levelLoadingMaxRetry: 3
      });
      this.hls.on(window.Hls.Events.SUBTITLE_TRACKS_UPDATED,(_,data)=>{
        if(signal.aborted)return;
        const index=(data.subtitleTracks||this.hls.subtitleTracks||[]).findIndex(english);
        this.hls.subtitleDisplay=false;
        this.hls.subtitleTrack=index;
      });
      // hls.js has already applied MPEGTS and discontinuity offsets to these cues.
      const parsed={cues:[]},seen=new Set();
      this.hls.on(window.Hls.Events.CUES_PARSED,(_,data)=>{
        if(signal.aborted||data.type!=='subtitles'||!english(this.hls.subtitleTracks[this.hls.subtitleTrack]||{}))return;
        const before=parsed.cues.length;
        for(const cue of data.cues){
          const key=[cue.startTime,cue.endTime,cue.text].join('|');
          if(!seen.has(key)){seen.add(key);parsed.cues.push(cue);}
        }
        if(parsed.cues.length===before)return;
        parsed.cues.sort((a,b)=>a.startTime-b.startTime);
        this.useEmbedded(parsed);
      });
      this.video.defaultPlaybackRate = this.video.playbackRate = Number(this.speedSelect.value);
      this.hls.on(window.Hls.Events.MANIFEST_PARSED, (_,manifest) => {
        if(streamToken !== this.streamToken)return;
        const englishIndex=this.hls.subtitleTracks?.findIndex(english)??-1;
        if(englishIndex>=0){this.hls.subtitleDisplay=false;this.hls.subtitleTrack=englishIndex;}
        else if(!manifest?.subtitles?.some(english)&&!this.selectedTextTrack)fallback();
        this.setQualities(this.hls.levels.map(l=>l.height));
        if(this.qualityPreference!=="auto")this.hls.loadLevel=this.hls.levels.findIndex(l=>String(l.height)===this.qualityPreference);
        if (startTime > 0) this.video.currentTime = startTime;
        this.playAttachedStream(streamToken);
      });
      let networkRetries = 0, lastRetry=-Infinity;
      this.hls.on(window.Hls.Events.ERROR, (_, data) => {
        if (streamToken !== this.streamToken || !data) return;
        if(data.frag?.type==='subtitle'||/^subtitle/i.test(data.details||'')){
          if(!this.hls.subtitleTracks?.some(english)&&!this.selectedTextTrack)fallback();
          return;
        }
        // A failed segment is not a failed manifest. Keep the rendition list
        // and let HLS finish its built-in retries before considering failover.
        if(!data.fatal)return;
        if(data.type===window.Hls.ErrorTypes.NETWORK_ERROR&&!/^manifest/i.test(data.details)
            &&this.hls.levels.length&&performance.now()-lastRetry>30000){
          lastRetry=performance.now();
          if(this.qualityPreference!=='auto'){
            this.qualityPreference='auto';
            this.hls.loadLevel=-1;
            this.setQualities(this.hls.levels.map(l=>l.height));
          }
          this.hls.nextAutoLevel=0;
          this.hls.startLoad(this.video.currentTime,true);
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
      this.hls.loadSource(stream.url);
      if(!signal.aborted)this.hls.attachMedia(this.video);
    } else {
      if(stream.type==='hls')this.video.addEventListener('loadedmetadata',()=>{
        const embedded=Array.from(this.video.textTracks||[]).some(t=>['subtitles','captions'].includes(t.kind)&&english(t));
        if(!embedded&&!this.selectedTextTrack)fallback();
      },{once:true,signal});
      if (startTime > 0) {
        this.pendingSeek = () => { this.video.currentTime = startTime; this.pendingSeek = null; };
        this.video.addEventListener("loadedmetadata", this.pendingSeek, { once: true });
      }
      if(stream.type==='hls' && ['/proxy','/api/proxy'].includes(new URL(stream.url,location.href).pathname)) {
        const master=new URL(stream.url,location.href);master.searchParams.delete('quality');
        fetch(master,{signal,cache:'no-store'}).then(r=>r.text()).then(t=>{if(streamToken===this.streamToken)this.setQualities([...t.matchAll(/RESOLUTION=\d+x(\d+)/g)].map(m=>Number(m[1])))}).catch(()=>{});
      }
      this.video.src = stream.url;
      this.video.defaultPlaybackRate = this.video.playbackRate = Number(this.speedSelect.value);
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
    this.lastValidTime=resumeAt;
    this.detachStream();
    if(this.startDeadline&&performance.now()>=this.startDeadline){
      this.showPlaybackError('Video loading timed out. Please try again.');
      return;
    }
    if (this.activeSourceIndex + 1 < this.sources.length) {
      this.activeSourceIndex++;
      this.renderSources();
      this.attachStream(this.sources[this.activeSourceIndex], resumeAt);
    } else if(this.providerIndex<providers.length) {
      void this.nextProvider(resumeAt);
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
    clearTimeout(this.seekRecovery);
    ++this.streamToken;
    this.sourceController?.abort();
    this.translationController?.abort();
    this.currentStream=null;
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
    if(movie.type==="tv")this.offsetKey+=":"+movie.season+":"+movie.episode;
    this.subtitleOffset=0;
    try{
      const stored=localStorage.getItem(this.offsetKey);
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
    this.translationController?.abort();
    this.translationIndex=null;
    this.cues = [];
    this.activeCue = null;
    this.isTouchLocked = false;
    this.subtitleEnLine.innerHTML = "";
    this.subtitleBox.classList.add("hidden");
    this.hidePopover();
  }

  paintSentence() {
    if(!this.subtitleRuLine)return;
    const cue=this.activeCue;
    const ru=cue?(cueTranslation(cue.en)?.ru||cue.ru||cachedSentence(cue.en)):'';
    if(this.subtitleRuLine.textContent!==ru)this.subtitleRuLine.textContent=ru;
  }

  syncSubtitleAt(videoTime) {
    const offset=this.subtitleOffset || this.dialogueShift || 0;
    const translationIndex=this.cues.findIndex(c=>c.end>=videoTime-offset);
    if(!this.sourceController?.signal.aborted&&!this.video.seeking&&this.cues.length&&(this.extendingTrack||this.translationTrack!==this.cues||this.translationIndex!==translationIndex)){
      const reset=this.translationTrack!==this.cues||this.translationIndex==null||(!this.extendingTrack&&Math.abs(translationIndex-this.translationIndex)>10);
      this.extendingTrack=false;
      this.translationIndex=translationIndex;
      this.translationTrack=this.cues;if(reset){this.translationController?.abort();this.translationController=new AbortController();}
      const track=this.cues;
      prepareCueTranslations(track,{mediaKey:`${this.playingMovie?.type||'movie'}:${this.playingMovie?.tmdbId}:${this.playingMovie?.season||0}:${this.playingMovie?.episode||0}`,getCurrentTime:()=>this.video.currentTime-offset,type:this.playingMovie?.type||'movie',signal:AbortSignal.any([this.translationController.signal,...(this.loadController?[this.loadController.signal]:[])]),onUpdate:()=>{
        if(this.cues!==track)return;
        for(const cue of track.slice(translationIndex,translationIndex+21)){if(cue.baked)continue;const pack=cueTranslation(cue.en);if(pack)cue.ru=pack.ru;}
        this.paintSentence();
        if(this.activeWordEl&&this.activeCue)this.showPreparedTranslation(this.popoverWordEn.textContent,this.activeCue);
      }}).catch(()=>{});
    }

    if (!this.subtitlesEnabled || !this.cues.length) {
      this.activeCue = null;
      this.hidePopover();
      this.subtitleBox.classList.add("hidden");
      return;
    }

    const effectiveTime = videoTime - offset;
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
    this.paintSentence();
    this.hidePopover();

    // Во время немых начальных титров или пауз между репликами блок полностью скрыт
    if (!cue) {
      this.subtitleBox.classList.add("hidden");
      this.subtitleEnLine.innerHTML = "";
      return;
    }

    this.renderCueWords(cue);
    // Do not wait for IndexedDB or the background window. A pointer leaving
    // a word must not cancel the translation of the visible sentence.
    if(!cue.ru&&!cueTranslation(cue.en)?.ru){
      const signal=this.sourceController?.signal;
      translateSentence(cue.en,{signal}).then(ru=>{
        if(!ru||signal?.aborted||this.activeCue!==cue)return;
        cue.ru=ru;
        storeCueTranslation({en:cue.en,ru});
        this.paintSentence();
        if(this.activeWordEl)this.popoverSentenceRu.textContent=ru;
      });
    }
    this.subtitleBox.classList.remove("hidden");

  }

  renderCueWords(cue) {
    this.subtitleEnLine.innerHTML = "";
    let cursor=0;
    for (const match of cue.en.matchAll(wordPattern)) {
      const word=match[0];
      this.subtitleEnLine.append(cue.en.slice(cursor,match.index));
      cursor=match.index+word.length;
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
    }
    this.subtitleEnLine.append(cue.en.slice(cursor));
  }

  handleWordInspect(wordEl, word, cue, showContinueBtn) {
    clearTimeout(this.popoverLeaveTimer);
    if (!this.activeWordEl) this.resumeAfterInspect = !this.video.paused;
    this.video.pause();

    if (this.activeWordEl) {
      this.activeWordEl.classList.remove("active");
    }
    this.displayedWord=null;
    this.activeWordEl = wordEl;
    wordEl.classList.add("active");

    this.saveWordBtn.textContent="Save word";
    this.popoverWordEn.textContent = word;
    this.showPreparedTranslation(word,cue);
    this.wakeControls();this.popover.classList.remove('hidden');this.positionPopover(wordEl);
    const token=++this.lookupToken;
    this.wordController?.abort();
    this.wordController=new AbortController();
    const signal=this.wordController.signal,key=wordKey(word);
    const pack=cueTranslation(cue.en);
    const meaning=cue.words?.[key]?.ru||pack?.words[key]||cachedWord(key,cue.en)||lookupLocalWord(key,{contextual:true});
    const sentence=pack?.ru||cue.ru||cachedSentence(cue.en);
    if(meaning&&!pack?.words[key])storeCueTranslation({en:cue.en,words:{[key]:meaning}});
    const current=()=>!signal.aborted&&token===this.lookupToken&&this.activeCue===cue;
    // Let either result paint immediately, even when the other provider is slow.
    const wordJob=!meaning&&translateWord(key,{sentence:cue.en,signal}).then(value=>{
      if(!current())return;
      if(value)storeCueTranslation({en:cue.en,words:{[key]:value}});
      this.popoverWordRu.textContent=value||cueTranslation(cue.en)?.words[key]||lookupLocalWord(key)||'Translation unavailable. Try again.';
    });
    const sentenceJob=!sentence&&translateSentence(cue.en,{signal}).then(ru=>{
      if(!current())return;
      if(ru){storeCueTranslation({en:cue.en,ru});this.paintSentence();}
      this.popoverSentenceRu.textContent=ru||cueTranslation(cue.en)?.ru||'Translation unavailable. Try again.';
    });
    return Promise.allSettled([wordJob,sentenceJob]);
  }

  showPreparedTranslation(word,cue) {
    const pack=cueTranslation(cue.en),key=wordKey(word);
    const meaning=cue.words?.[key]?.ru||pack?.words[key]||cachedWord(key,cue.en)||lookupLocalWord(key);
    const sentence=pack?.ru||cue.ru||cachedSentence(cue.en);
    if(meaning||this.activeWordEl!==this.displayedWord)this.popoverWordRu.textContent=meaning||'Translating…';
    if(sentence||this.activeWordEl!==this.displayedWord)this.popoverSentenceRu.textContent=sentence||'Translating…';
    this.displayedWord=this.activeWordEl;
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
    retry.addEventListener('click', () => this.loadMedia(this.playingMovie, this.lastValidTime || 0,true));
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
