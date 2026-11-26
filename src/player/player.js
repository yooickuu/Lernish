import { resolveVideoStreams } from "../services/streams.js";
import { loadSubtitlesForMovie, translateSentence } from "../services/subtitles.js";
import { translateWord } from "../services/dictionary.js";

const ICONS = {
  play: `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>`,
  pause: `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`,
  volume: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
  muted: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>`
};

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export class CinePlayer {
  constructor() {
    this.overlay = document.getElementById("player-overlay");
    this.container = document.getElementById("player-container");
    this.video = document.getElementById("video-element");
    this.closeBtn = document.getElementById("player-close-btn");
    this.titleEl = document.getElementById("player-movie-title");
    this.sourcesEl = document.getElementById("player-sources");
    this.statusEl = document.getElementById("player-status");

    this.subtitleBox = document.getElementById("subtitle-box");
    this.subtitleEnLine = document.getElementById("subtitle-en-line");
    this.popover = document.getElementById("word-popover");
    this.popoverWordEn = document.getElementById("popover-word-en");
    this.popoverWordRu = document.getElementById("popover-word-ru");
    this.popoverSentenceRu = document.getElementById("popover-sentence-ru");
    this.popoverContinueBtn = document.getElementById("popover-continue-btn");

    this.playBtn = document.getElementById("ctrl-play-btn");
    this.muteBtn = document.getElementById("ctrl-mute-btn");
    this.volumeSlider = document.getElementById("ctrl-volume");
    this.timeEl = document.getElementById("ctrl-time");
    this.timelineWrap = document.getElementById("timeline-wrap");
    this.timelineProgress = document.getElementById("timeline-progress");
    this.timelineBuffer = document.getElementById("timeline-buffer");
    this.subMinusBtn = document.getElementById("ctrl-sub-minus");
    this.subOffsetEl = document.getElementById("ctrl-sub-offset");
    this.subPlusBtn = document.getElementById("ctrl-sub-plus");
    this.subsToggleBtn = document.getElementById("ctrl-subs-toggle");
    this.fullscreenBtn = document.getElementById("ctrl-fullscreen-btn");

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

    this.video.addEventListener("click", () => {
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

    // Подстройка тайминга субтитров (-0.5с / 0.0с / +0.5с)
    this.subMinusBtn.addEventListener("click", () => this.shiftSubtitleOffset(-0.5));
    this.subPlusBtn.addEventListener("click", () => this.shiftSubtitleOffset(0.5));
    this.subOffsetEl.addEventListener("click", () => {
      this.subtitleOffset = 0;
      this.updateOffsetUI();
      this.syncSubtitleAt(this.video.currentTime);
    });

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

    this.fullscreenBtn.addEventListener("click", () => this.toggleFullscreen());

    this.timelineWrap.addEventListener("click", (e) => {
      if (!Number.isFinite(this.video.duration) || this.video.duration <= 0) return;
      const rect = this.timelineWrap.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      this.video.currentTime = ratio * this.video.duration;
    });

    this.video.addEventListener("play", () => {
      this.playBtn.innerHTML = ICONS.pause;
      this.startSubtitleClock();
    });

    this.video.addEventListener("pause", () => {
      this.playBtn.innerHTML = ICONS.play;
      cancelAnimationFrame(this.subtitleFrame);
      this.subtitleFrame = null;
      this.syncSubtitleAt(this.video.currentTime);
    });

    this.video.addEventListener("waiting", () => {
      this.showStatus("Буферизация...");
    });

    this.video.addEventListener("playing", () => {
      clearTimeout(this.startTimer);
      this.hideStatus();
    });

    this.video.addEventListener("canplay", () => {
      clearTimeout(this.startTimer);
      if (!this.video.paused) this.hideStatus();
    });

    this.video.addEventListener("loadedmetadata", () => {
      this.syncTimeUI();
    });

    this.video.addEventListener("timeupdate", () => {
      this.syncTimeUI();
      this.syncSubtitleAt(this.video.currentTime);
    });

    this.video.addEventListener("seeking", () => this.syncSubtitleAt(this.video.currentTime));
    this.video.addEventListener("seeked", () => this.syncSubtitleAt(this.video.currentTime));

    this.video.addEventListener("progress", () => {
      if (!this.video.duration || !this.video.buffered.length) return;
      const end = this.video.buffered.end(this.video.buffered.length - 1);
      const pct = Math.min(100, (end / this.video.duration) * 100);
      this.timelineBuffer.style.width = `${pct}%`;
    });

    this.video.addEventListener("error", () => {
      if (this.video.getAttribute("src") || this.hls) this.failSource("Источник не смог загрузить видео.");
    });

    this.subtitleBox.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse" && !this.isTouchLocked) {
        const resume = this.resumeAfterInspect;
        this.hidePopover();
        if (resume) this.video.play().catch(() => {});
      }
    });

    this.popoverContinueBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.resumeFromPopover();
    });

    document.addEventListener("keydown", (e) => {
      if (this.overlay.classList.contains("hidden")) return;
      if (e.key === "Escape") {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else {
          this.close();
        }
      } else if (e.code === "Space") {
        e.preventDefault();
        this.togglePlay();
      }
    });
  }

  shiftSubtitleOffset(delta) {
    this.subtitleOffset = Math.round((this.subtitleOffset + delta) * 10) / 10;
    this.updateOffsetUI();
    this.syncSubtitleAt(this.video.currentTime);
  }

  updateOffsetUI() {
    const sign = this.subtitleOffset > 0 ? "+" : "";
    this.subOffsetEl.textContent = `${sign}${this.subtitleOffset.toFixed(1)}с`;
  }

  renderSources() {
    this.sourcesEl.innerHTML = "";
    this.sources.forEach((src, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `source-btn${index === this.activeSourceIndex ? " active" : ""}`;
      btn.textContent = src.label;
      btn.addEventListener("click", () => {
        if (index === this.activeSourceIndex) return;
        const resumeAt = this.video.currentTime || 0;
        this.activeSourceIndex = index;
        this.renderSources();
        this.showStatus(`Переключение на ${src.label}...`);
        this.attachStream(src, resumeAt);
      });
      this.sourcesEl.appendChild(btn);
    });
  }

  async open(movie) {
    const token = ++this.openToken;
    this.loadController?.abort();
    this.loadController = new AbortController();
    const signal = this.loadController.signal;
    this.detachStream();
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    document.body.classList.add("no-scroll");

    this.titleEl.textContent = `${movie.titleRu} (${movie.titleEn})`;
    this.sources = [];
    this.activeSourceIndex = 0;
    this.sourcesEl.innerHTML = "";
    this.subtitleOffset = 0;
    this.updateOffsetUI();
    this.showStatus("Поиск видеопотока и субтитров...");
    this.resetSubtitles();

    // Загрузка субтитров не блокирует старт видео.
    loadSubtitlesForMovie(movie, { signal }).then((subsResult) => {
      if (token !== this.openToken) return;
      this.cues = subsResult.cues || [];
      this.subsToggleBtn.title = subsResult.source || "Субтитры";
      this.syncSubtitleAt(this.video.currentTime);
    });
    const streamResult = await resolveVideoStreams(movie, { signal });
    if (token !== this.openToken) return;
    this.sources = streamResult.sources || [];

    if (!this.sources.length) {
      this.showStatus(
        streamResult.error ||
          "Видеопоток не найден на внешних серверах. Попробуйте позже."
      );
      return;
    }

    this.renderSources();
    this.attachStream(this.sources[0]);
  }

  attachStream(stream, startTime = 0) {
    this.detachStream();
    this.activeCue = null;
    this.subtitleBox.classList.add("hidden");
    this.hidePopover();
    const streamToken = this.streamToken;
    this.showStatus(stream.url.includes("torrent-stream") ? "Подключение к источнику и загрузка видео…" : "Загрузка видео…");
    this.startTimer = setTimeout(() => this.failSource("Источник не передал видео за 45 секунд. Попробуйте другой фильм или повторите позже."), 45000);

    if (stream.type === "hls" && window.Hls && window.Hls.isSupported()) {
      this.hls = new window.Hls({ enableWorker: true });
      this.hls.loadSource(stream.url);
      this.hls.attachMedia(this.video);
      this.hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (startTime > 0) this.video.currentTime = startTime;
        this.playAttachedStream(streamToken);
      });
      this.hls.on(window.Hls.Events.ERROR, (_, data) => {
        if (data && data.fatal) {
          this.failSource("Ошибка загрузки HLS-потока.");
        }
      });
    } else {
      if (startTime > 0) {
        this.pendingSeek = () => { this.video.currentTime = startTime; this.pendingSeek = null; };
        this.video.addEventListener("loadedmetadata", this.pendingSeek, { once: true });
      }
      this.video.src = stream.url;
      this.video.load();
      this.playAttachedStream(streamToken);
    }
  }

  playAttachedStream(token) {
    this.video.play().catch((error) => {
      if (token !== this.streamToken || error.name === "AbortError") return;
      if (error.name === "NotAllowedError") {
        this.showStatus("Видео готовится. Нажмите ▶ для воспроизведения.");
      } else {
        this.failSource("Браузер не смог воспроизвести этот источник.");
      }
    });
  }

  failSource(message) {
    const resumeAt = this.video.currentTime || 0;
    this.detachStream();
    if (this.activeSourceIndex + 1 < this.sources.length) {
      this.activeSourceIndex++;
      this.renderSources();
      this.attachStream(this.sources[this.activeSourceIndex], resumeAt);
    } else {
      this.showStatus(message);
    }
  }

  destroyHls() {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
  }

  detachStream() {
    ++this.streamToken;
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
      if (!this.video.paused && !this.video.ended) this.subtitleFrame = requestAnimationFrame(tick);
    };
    tick();
  }

  close() {
    ++this.openToken;
    this.loadController?.abort();
    this.detachStream();
    this.resetSubtitles();

    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }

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
    if (!document.fullscreenElement) {
      this.container.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }

  syncVolumeUI() {
    const muted = this.video.muted || this.video.volume === 0;
    this.muteBtn.innerHTML = muted ? ICONS.muted : ICONS.volume;
    if (!muted) {
      this.volumeSlider.value = String(this.video.volume);
    }
  }

  syncTimeUI() {
    const cur = this.video.currentTime || 0;
    const dur = this.video.duration || 0;
    this.timeEl.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
    const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
    this.timelineProgress.style.width = `${pct}%`;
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
    if (!this.subtitlesEnabled || !this.cues.length) {
      this.activeCue = null;
      this.hidePopover();
      this.subtitleBox.classList.add("hidden");
      return;
    }

    const effectiveTime = videoTime - this.subtitleOffset;
    const cue =
      this.cues.find((item) => effectiveTime >= item.start && effectiveTime <= item.end) || null;

    if (cue === this.activeCue) {
      this.subtitleBox.classList.toggle("hidden", !cue);
      return;
    }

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
    const tokens = cue.en.split(/(\s+)/);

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

      span.addEventListener("pointerenter", (e) => {
        if (e.pointerType === "mouse") {
          this.isTouchLocked = false;
          this.handleWordInspect(span, word, cue, false);
        }
      });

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
    if (!this.activeWordEl) this.resumeAfterInspect = !this.video.paused;
    this.video.pause();

    if (this.activeWordEl) {
      this.activeWordEl.classList.remove("active");
    }
    this.activeWordEl = wordEl;
    wordEl.classList.add("active");

    this.popoverWordEn.textContent = word;
    this.popoverWordRu.textContent = "...";
    this.popoverSentenceRu.textContent = cue.ru || "Перевод предложения...";
    this.popoverContinueBtn.classList.toggle("hidden", !showContinueBtn);
    this.popover.classList.remove("hidden");

    this.positionPopover(wordEl);

    const token = ++this.lookupToken;
    const [wordRu, sentenceRu] = await Promise.all([
      translateWord(word),
      cue.ru ? Promise.resolve(cue.ru) : translateSentence(cue.en)
    ]);

    if (token !== this.lookupToken) return;

    this.popoverWordRu.textContent = wordRu || "Перевод недоступен";
    if (!cue.ru && sentenceRu) {
      cue.ru = sentenceRu;
    }
    this.popoverSentenceRu.textContent = cue.ru || "Перевод предложения недоступен";
    this.positionPopover(wordEl);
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
  }

  showStatus(text) {
    this.statusEl.textContent = text;
    this.statusEl.classList.remove("hidden");
  }

  hideStatus() {
    this.statusEl.classList.add("hidden");
  }
}
