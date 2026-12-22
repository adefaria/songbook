// Javascript functions for controlling audio
function setCookie(name, value, days) {
  let expires = "";
  if (days) {
    const date = new Date();
    date.setTime(date.getTime() + (days * 24 * 60 * 60 * 1000));
    expires = "; expires=" + date.toUTCString();
  }
  document.cookie = name + "=" + (value || "")  + expires + "; path=/";
}

function getCookie(name) {
  const nameEQ = name + "=";
  const ca = document.cookie.split(';');
  for(let i=0;i < ca.length;i++) {
    let c = ca[i];
    while (c.charAt(0)==' ') c = c.substring(1,c.length);
    if (c.indexOf(nameEQ) == 0) return c.substring(nameEQ.length,c.length);
  }
  return null;
}

var starttime = 0;
var endtime = 0;
var isMarkASet = false;
var isMarkBSet = false;
var ascrollpoint = 0;
var bscrollpoint = 0;

var song, interval, scroll, body;

function parseTime(input) {
  if (typeof input === "number") return input;
  if (!input) return null;
  input = String(input).trim();
  if (!input || input.toLowerCase() === "not set") return null;

  const parts = input.split(":").map(p => p.trim());
  if (parts.length === 1) {
    const secs = parseFloat(parts[0]);
    return isNaN(secs) ? null : Math.max(0, secs);
  } else if (parts.length === 2) {
    const mins = parseFloat(parts[0]);
    const secs = parseFloat(parts[1]);
    if (isNaN(mins) || isNaN(secs)) return null;
    return Math.max(0, mins * 60 + secs);
  } else if (parts.length === 3) {
    const hours = parseFloat(parts[0]);
    const mins = parseFloat(parts[1]);
    const secs = parseFloat(parts[2]);
    if (isNaN(hours) || isNaN(mins) || isNaN(secs)) return null;
    return Math.max(0, hours * 3600 + mins * 60 + secs);
  }
  return null;
}

/**
 * Navigates to the next song in the setlist if setlist data is available.
 * This function relies on global variables `setlistSongs`, `currentSongIndex`,
 * and `setlistName` being defined in the HTML page by the server.
 */
function goToNextSong() {
  // Check if the necessary setlist variables exist.
  if (
    typeof setlistSongs !== "undefined" &&
    typeof currentSongIndex !== "undefined" &&
    typeof setlistName !== "undefined"
  ) {
    const nextSongIndex = currentSongIndex + 1;

    // Check if there is a next song in the array.
    if (nextSongIndex < setlistSongs.length) {
      const nextSongFile = setlistSongs[nextSongIndex];
      // Construct the URL for the next song page.
      window.location.href = `webchord.cgi?chordpro=${encodeURIComponent(
        nextSongFile
      )}&setlist=${encodeURIComponent(setlistName)}&songidx=${nextSongIndex}`;
    } else {
      // Optionally, navigate back to the setlist display page when the set is over.
      window.location.href = `displayset.php?set=${encodeURIComponent(
        setlistName
      )}`;
    }
  }
}

/**
 * Navigates to the next song in the setlist if available.
 * Prefers the server-generated next link, falling back to setlistSongs.
 * @returns {boolean} True if navigation was initiated, false otherwise.
 */
function navigateToNextSong() {
  const nextLink = document.querySelector("a.nav-button.next-link");
  if (nextLink && nextLink.href) {
    window.location.href = nextLink.href;
    return true;
  }

  if (
    typeof setlistSongs !== "undefined" &&
    typeof currentSongIndex !== "undefined" &&
    typeof setlistName !== "undefined"
  ) {
    for (let i = currentSongIndex + 1; i < setlistSongs.length; i++) {
      if (setlistSongs[i]) {
        window.location.href = `webchord.cgi?chordpro=${encodeURIComponent(
          setlistSongs[i]
        )}&setlist=${encodeURIComponent(setlistName)}&songidx=${i}`;
        return true;
      }
    }
  }

  return false;
}

/**
 * Navigates to the previous song in the setlist if available.
 * Prefers the server-generated previous link, falling back to setlistSongs.
 * @returns {boolean} True if navigation was initiated, false otherwise.
 */
function navigateToPrevSong() {
  const prevLink = document.querySelector("a.nav-button.prev-link");
  if (prevLink && prevLink.href) {
    window.location.href = prevLink.href;
    return true;
  }

  if (
    typeof setlistSongs !== "undefined" &&
    typeof currentSongIndex !== "undefined" &&
    typeof setlistName !== "undefined"
  ) {
    for (let i = currentSongIndex - 1; i >= 0; i--) {
      if (setlistSongs[i]) {
        window.location.href = `webchord.cgi?chordpro=${encodeURIComponent(
          setlistSongs[i]
        )}&setlist=${encodeURIComponent(setlistName)}&songidx=${i}`;
        return true;
      }
    }
  }

  return false;
}

// Key constants
const KEY_SPACE = "Space";
const KEY_ARROW_LEFT = "ArrowLeft";
const KEY_ARROW_RIGHT = "ArrowRight";
const KEY_A = "KeyA"; // For 'seta'
const KEY_B = "KeyB"; // For 'setb'
const KEY_C = "KeyC"; // For 'cleara' (historically 'C')
const KEY_D = "KeyD"; // For 'download'
const KEY_N = "KeyN"; // For 'next song'
const KEY_P = "KeyP"; // For 'previous song'
const KEY_R = "KeyR"; // For 'return2start'=

const howmanysecs = 10;
const oneSec = 1000;

function loop() {
  // If endtime is not set then we can't loop
  if (!isMarkBSet || endtime == 0) return;

  // if we're past the endtime then it's time to start back at the A marker
  if (song.currentTime > endtime) {
    song.currentTime = isMarkASet ? starttime : 0;
    if (ascrollpoint != 0) window.scrollTo(0, ascrollpoint);
  } // if
} // loop




document.addEventListener("DOMContentLoaded", function () {
  song = document.getElementById("song_audio_player");
  body = document.body; // Use document.body directly

  if (!song) {
    console.error(
      "Audio player #song_audio_player not found. Audio controls will not work."
    );
    return;
  }

  // Prevent audio player from stealing focus (which breaks shortcuts)
  song.addEventListener("focus", function () {
    this.blur();
  });

  // Initialize times. `endtime` will be accurately set on `loadedmetadata`.
  starttime = 0; // Default start is the very beginning
  endtime = song.duration || 0; // Initial guess, will be updated

  song.addEventListener("loadedmetadata", function () {
    endtime = song.duration;
    // If 'C' (clear) was pressed, starttime is 0, endtime is duration.
    // If 'A' was set, starttime is its value.
    // If 'B' was set, endtime is its value.
    // This ensures loop() uses the correct duration from the start.
  });

  // Cast keepalive indicator: draws a tiny 30fps equalizer in the corner while
  // audio plays so tab-casting receives continuous video frames for A/V sync.
  let castKeepaliveRaf = null;
  let castKeepaliveInterval = null;
  let castKeepaliveCanvas = null;
  let castKeepaliveLastFrame = 0;

  function ensureCastKeepaliveCanvas() {
    if (castKeepaliveCanvas) return castKeepaliveCanvas;
    const canvas = document.createElement("canvas");
    canvas.id = "cast_keepalive_indicator";
    canvas.width = 16;
    canvas.height = 14;
    canvas.title = "Audio playing";
    canvas.style.cssText =
      "position:fixed;bottom:8px;right:8px;width:16px;height:14px;" +
      "pointer-events:none;z-index:9999;opacity:0.6;display:none;" +
      "transform:translateZ(0);";
    document.body.appendChild(canvas);
    castKeepaliveCanvas = canvas;
    return canvas;
  }

  function drawCastKeepaliveBars(timestamp) {
    const canvas = ensureCastKeepaliveCanvas();
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#4a9eff";
      const t = timestamp * 0.008;
      const barWidth = 3;
      const gap = 3;
      for (let i = 0; i < 3; i++) {
        const h = Math.max(3, Math.round(7 + 6 * Math.sin(t + i * 1.7)));
        ctx.fillRect(1 + i * (barWidth + gap), canvas.height - h, barWidth, h);
      }
    }
  }

  function renderCastKeepaliveFrame(timestamp) {
    if (!song || song.paused || song.ended) {
      stopCastKeepalive();
      return;
    }
    // Use 30ms threshold so 60Hz rAF (16.67ms) hits every 2nd vSync cleanly (~30fps)
    // instead of missing 33ms on minor jitter and dropping to 20fps.
    if (timestamp - castKeepaliveLastFrame >= 30) {
      castKeepaliveLastFrame = timestamp;
      drawCastKeepaliveBars(timestamp);
    }
    castKeepaliveRaf = requestAnimationFrame(renderCastKeepaliveFrame);
  }

  function startCastKeepalive() {
    if (castKeepaliveRaf !== null) return;
    const canvas = ensureCastKeepaliveCanvas();
    canvas.style.display = "block";
    castKeepaliveLastFrame = 0;
    castKeepaliveRaf = requestAnimationFrame(renderCastKeepaliveFrame);
    if (castKeepaliveInterval === null) {
      // Fallback for when the tab is backgrounded and rAF is suspended
      castKeepaliveInterval = setInterval(function () {
        if (!song || song.paused || song.ended) {
          stopCastKeepalive();
          return;
        }
        if (document.hidden) {
          drawCastKeepaliveBars(performance.now());
        }
      }, 100);
    }
  }

  function stopCastKeepalive() {
    if (castKeepaliveRaf !== null) {
      cancelAnimationFrame(castKeepaliveRaf);
      castKeepaliveRaf = null;
    }
    if (castKeepaliveInterval !== null) {
      clearInterval(castKeepaliveInterval);
      castKeepaliveInterval = null;
    }
    if (castKeepaliveCanvas) {
      castKeepaliveCanvas.style.display = "none";
    }
  }

  song.addEventListener("play", function () {
    this.muted = false;
    clearInterval(interval); // Clear existing intervals to prevent duplicates
    interval = setInterval(loop, oneSec);
    startCastKeepalive();
    if (typeof recordRecentSong === "function") {
      recordRecentSong();
    }

    // Scroll to A marker or top when play starts
    if (ascrollpoint !== 0) {
      window.scrollTo(0, ascrollpoint);
    } else if (starttime === 0 && song.currentTime === 0) {
      // If no A marker and starting from beginning
      window.scrollTo(0, 0);
    }
  });

  song.addEventListener("pause", function () {
    clearInterval(interval);
    stopCastKeepalive();
  });

  song.addEventListener("ended", function () {
    stopCastKeepalive();
    const autoplayEnabled = getCookie("songbook_autoplay") !== "false";
    if (autoplayEnabled) {
      // When the song ends, automatically navigate to the next song.
      goToNextSong();
    }
  });

  // If the song is already playing due to autoplay when this script runs
  if (!song.paused) {
    startCastKeepalive();
    if (typeof recordRecentSong === "function") {
      recordRecentSong();
    }
  }

  function formatSongbookTime(seconds) {
    if (isNaN(seconds) || seconds === null) return "not set";
    const total = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    const formattedSecs = secs < 10 ? "0" + secs : secs;
    return `${mins}:${formattedSecs}`;
  }

  function updateSongbookMarkerUI() {
    const aElement = document.getElementById("a");
    if (aElement) {
      if (aElement.querySelector("input")) return;
      if (isMarkASet) {
        aElement.classList.add("set");
        aElement.innerHTML = formatSongbookTime(starttime);
      } else {
        aElement.classList.remove("set");
        aElement.innerHTML = '<span class="not-set">not set</span>';
      }
    }
    const bElement = document.getElementById("b");
    if (bElement) {
      if (bElement.querySelector("input")) return;
      if (isMarkBSet && endtime > 0 && endtime <= (song.duration || Infinity)) {
        bElement.classList.add("set");
        bElement.innerHTML = formatSongbookTime(endtime);
      } else {
        bElement.classList.remove("set");
        bElement.innerHTML = '<span class="not-set">not set</span>';
      }
    }
  }

  let activeSongbookEditFinish = null;

  function cancelActiveSongbookEdit() {
    if (activeSongbookEditFinish) {
      activeSongbookEditFinish(false, true);
      activeSongbookEditFinish = null;
    }
  }

  function setMarkA(val) {
    if (!song) return;
    const newTime = typeof val === "number" ? val : song.currentTime;
    if (isMarkBSet && newTime >= endtime) {
      isMarkASet = false;
      starttime = 0;
      isMarkBSet = false;
      endtime = song.duration;
      updateSongbookMarkerUI();
      if (typeof showToast === 'function') {
        showToast('Invalid range: Mark A & B unset');
      }
      return;
    }
    starttime = newTime;
    isMarkASet = true;
    ascrollpoint = window.pageYOffset;
    updateSongbookMarkerUI();
    if (typeof showToast === 'function') {
      showToast(`Mark A: ${formatSongbookTime(starttime)}`);
    }
  }

  function setMarkB(val) {
    if (!song) return;
    const newTime = typeof val === "number" ? val : song.currentTime;
    if (isMarkASet && newTime <= starttime) {
      isMarkASet = false;
      starttime = 0;
      isMarkBSet = false;
      endtime = song.duration;
      updateSongbookMarkerUI();
      if (typeof showToast === 'function') {
        showToast('Invalid range: Mark A & B unset');
      }
      return;
    }
    endtime = newTime;
    isMarkBSet = true;
    bscrollpoint = window.pageYOffset;
    updateSongbookMarkerUI();
    if (typeof showToast === 'function') {
      showToast(`Mark B: ${formatSongbookTime(endtime)}`);
    }
  }

  function toggleMarkA() {
    cancelActiveSongbookEdit();
    if (isMarkASet) {
      isMarkASet = false;
      starttime = 0;
      updateSongbookMarkerUI();
      if (typeof showToast === 'function') {
        showToast('Mark A unset');
      }
    } else {
      setMarkA(song.currentTime);
    }
  }

  function toggleMarkB() {
    cancelActiveSongbookEdit();
    if (isMarkBSet) {
      isMarkBSet = false;
      endtime = song.duration;
      updateSongbookMarkerUI();
      if (typeof showToast === 'function') {
        showToast('Mark B unset');
      }
    } else {
      setMarkB(song.currentTime);
    }
  }

  function clearMarkers() {
    cancelActiveSongbookEdit();
    if (!song) return;
    starttime = 0;
    endtime = song.duration;
    isMarkASet = false;
    isMarkBSet = false;
    ascrollpoint = 0;
    bscrollpoint = 0;
    updateSongbookMarkerUI();
    if (typeof showToast === 'function') {
      showToast("A-B Loop cleared");
    }
  }

  function startEditingSongbookMarker(isMarkerA) {
    const el = document.getElementById(isMarkerA ? "a" : "b");
    if (!el || !song || el.querySelector("input")) return;

    cancelActiveSongbookEdit();

    let initialText = "";
    if (isMarkerA) {
      initialText = isMarkASet ? formatSongbookTime(starttime) : (song.currentTime > 0 ? formatSongbookTime(song.currentTime) : "0:00");
    } else {
      initialText = (isMarkBSet && endtime > 0 && endtime <= (song.duration || Infinity))
        ? formatSongbookTime(endtime)
        : (song.currentTime > 0 ? formatSongbookTime(song.currentTime) : "0:00");
    }

    const input = document.createElement("input");
    input.type = "text";
    input.className = "mark-val-input";
    input.value = initialText;
    input.title = "Enter time (e.g. 9, 0:09, 1:30)";

    el.innerHTML = "";
    el.appendChild(input);
    input.focus();
    input.select();

    let committed = false;

    function finish(save, wasCancelled) {
      if (committed) return;
      committed = true;
      activeSongbookEditFinish = null;

      const raw = input.value.trim();
      if (input.parentNode) {
        input.parentNode.removeChild(input);
      }

      if (!wasCancelled) {
        if (save) {
          if (!raw) {
            if (isMarkerA) {
              isMarkASet = false;
              starttime = 0;
              if (typeof showToast === 'function') showToast('Mark A unset');
            } else {
              isMarkBSet = false;
              endtime = song.duration;
              if (typeof showToast === 'function') showToast('Mark B unset');
            }
          } else {
            const parsed = parseTime(raw);
            if (parsed !== null && !isNaN(parsed)) {
              const targetTime = Math.min(song.duration || Infinity, Math.max(0, parsed));
              if (isMarkerA) {
                setMarkA(targetTime);
              } else {
                setMarkB(targetTime);
              }
            } else {
              if (isMarkerA) {
                isMarkASet = false;
                starttime = 0;
                if (typeof showToast === 'function') showToast('Invalid time: Mark A unset');
              } else {
                isMarkBSet = false;
                endtime = song.duration;
                if (typeof showToast === 'function') showToast('Invalid time: Mark B unset');
              }
            }
          }
        }
      }
      updateSongbookMarkerUI();
    }

    activeSongbookEditFinish = finish;

    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        finish(true, false);
      } else if (e.key === "Escape") {
        e.preventDefault();
        finish(false, true);
      }
      e.stopPropagation();
    });

    input.addEventListener("blur", function () {
      finish(true, false);
    });

    input.addEventListener("click", function (e) {
      e.stopPropagation();
    });
  }

  const elA = document.getElementById("a");
  if (elA) {
    elA.title = "Click to edit time";
    elA.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      startEditingSongbookMarker(true);
    });
  }

  const elB = document.getElementById("b");
  if (elB) {
    elB.title = "Click to edit time";
    elB.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      startEditingSongbookMarker(false);
    });
  }

  const btnMarkA = document.getElementById("btn-mark-a");
  if (btnMarkA) {
    btnMarkA.addEventListener("click", function (e) {
      e.preventDefault();
      toggleMarkA();
    });
  }

  const btnMarkB = document.getElementById("btn-mark-b");
  if (btnMarkB) {
    btnMarkB.addEventListener("click", function (e) {
      e.preventDefault();
      toggleMarkB();
    });
  }

  const btnClear = document.getElementById("clear-loop");
  if (btnClear) {
    btnClear.addEventListener("mousedown", function () {
      clearMarkers();
    });
    btnClear.addEventListener("click", function (e) {
      e.preventDefault();
      clearMarkers();
    });
  }

  const speedSelect = document.getElementById("playback-speed");
  if (speedSelect && song) {
    const applySpeed = function () {
      const rate = parseFloat(speedSelect.value) || 1.0;
      song.playbackRate = rate;
      if ("preservesPitch" in song) song.preservesPitch = true;
    };
    speedSelect.addEventListener("change", applySpeed);
    song.addEventListener("loadedmetadata", applySpeed);
    applySpeed();
  }

  document.addEventListener("keydown", function (e) {
    if (!song) return; // Ensure song element is available

    const targetTagName = e.target.tagName ? e.target.tagName.toLowerCase() : "";
    // Allow standard typing in input fields, textareas, and contentEditable
    if (
      targetTagName === "input" ||
      targetTagName === "textarea" ||
      targetTagName === "select" ||
      e.target.isContentEditable
    ) {
      return;
    }

    // Ignore if modifier keys are pressed (e.g. Ctrl, Alt, Meta/Command)
    if (e.ctrlKey || e.altKey || e.metaKey) {
      return;
    }

    // Number keys 0-9: start playback at 0%, 10%, 20%, ..., 90% of the audio
    if (/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      const digit = parseInt(e.key, 10);
      const fraction = digit * 0.10;
      if (song.duration && !isNaN(song.duration)) {
        song.currentTime = song.duration * fraction;
      } else if (digit === 0) {
        song.currentTime = 0;
      }
      if (digit === 0) {
        window.scrollTo(0, 0);
      }
      song.muted = false;
      song.play().catch(err => console.log('Playback start error:', err));
      if (typeof showToast === 'function') {
        showToast(`Playing at ${digit * 10}%`);
      }
      return;
    }

    switch (e.code) {
      case KEY_SPACE:
        e.preventDefault();
        song.muted = false;
        if (song.paused) {
          if (isMarkASet && song.currentTime < starttime) {
            song.currentTime = starttime;
          } else if (song.currentTime === song.duration && !isMarkASet) {
            // If song ended and no A/B loop, restart from actual beginning
            song.currentTime = 0;
          }
          // Otherwise, it will resume from current position.
          song.play();
        } else {
          song.pause();
        }
        break;

      case KEY_R: // return2start (R key)
        e.preventDefault();
        if (isMarkASet) {
          song.currentTime = starttime;
          if (ascrollpoint !== 0) window.scrollTo(0, ascrollpoint);
          if (typeof showToast === 'function') {
            showToast(`Return to Mark A (${formatSongbookTime(starttime)})`);
          }
        } else {
          song.currentTime = 0;
          window.scrollTo(0, 0);
          if (typeof showToast === 'function') {
            showToast('Return to start');
          }
        }
        song.muted = false;
        const playPromise = song.play();
        if (playPromise !== undefined) {
          playPromise.catch((err) => {
            console.warn('Playback on Return failed:', err);
          });
        }
        break;

      case KEY_ARROW_LEFT:
        e.preventDefault();
        song.currentTime -= howmanysecs;
        song.muted = false;
        if (song.paused) song.play(); 
        break;

      case KEY_ARROW_RIGHT:
        e.preventDefault();
        song.currentTime += howmanysecs;
        song.muted = false;
        if (song.paused) song.play(); 
        break;

      case KEY_A: // Toggle Mark A
        e.preventDefault();
        toggleMarkA();
        break;

      case KEY_B: // Toggle Mark B
        e.preventDefault();
        toggleMarkB();
        break;

      case KEY_C: // cleara (C key) - clears both A and B
        e.preventDefault();
        clearMarkers();
        break;

      case KEY_D: // download (D key)
        e.preventDefault();
        const downloadLink = document.getElementById("download-link");
        if (downloadLink) {
          downloadLink.click();
        }
        break;
    }
  });
});

// Wait for the HTML document to be fully loaded before running the script
document.addEventListener("DOMContentLoaded", function () {
  const artistDropdown = document.getElementById("artist-select");

  if (artistDropdown) {
    artistDropdown.addEventListener("change", function () {
      const selectedArtist = this.value;
      if (selectedArtist) {
        const targetUrl = `displayartist.php?artist=${encodeURIComponent(
          selectedArtist
        )}`;
        window.location.href = targetUrl;
      }
    });
  }

  const setDropdown = document.getElementById("set-select");
  if (setDropdown) {
    setDropdown.addEventListener("change", function () {
      const selectedSet = this.value;
      if (selectedSet) {
        const targetUrl = `displayset.php?set=${encodeURIComponent(
          selectedSet
        )}`;
        window.location.href = targetUrl;
      }
    });
  }

  // *** Autocomplete Logic for Songs ***
  // *** Autocomplete Logic for Songs ***
  const searchInputs = document.querySelectorAll(".song-search-input, #song-search");

  // Helper to init a pair
  function initAutocomplete(songSearchInput, songResultsContainer) {
      if (!songSearchInput || !songResultsContainer) return;

      let currentFocus = -1;

      if (typeof allSongs === 'undefined') {
          console.error("allSongs variable is undefined! Check index.php generation.");
          return;
      }
      
      // Filter function
      function filterSongs(query) {
        if (!query) {
          closeAllLists();
          return;
        }
        
        if (!Array.isArray(allSongs)) {
            return;
        }
  
        const lowerQuery = query.toLowerCase();
        // Filter songs that contain the query string (case-insensitive) in title OR lyrics
        const matches = allSongs.filter(song => 
          song.title.toLowerCase().includes(lowerQuery) || 
          (song.lyrics && song.lyrics.toLowerCase().includes(lowerQuery))
        );
  
        displayResults(matches, lowerQuery);
      }
  
      // Display results function
      function displayResults(matches, query) {
        // Clear previous results
        songResultsContainer.innerHTML = "";
        currentFocus = -1;
  
        if (matches.length === 0) {
          songResultsContainer.classList.remove("show");
          return;
        }
        
        const safeQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`(${safeQuery})`, "gi");
  
        matches.forEach(song => {
          const item = document.createElement("div");
          item.className = "autocomplete-item";
          
          let displayHTML = "";
          
          // Highlight title match
          if (song.title.toLowerCase().includes(query)) {
             displayHTML = song.title.replace(regex, "<strong>$1</strong>");
          } else {
             displayHTML = song.title; // No title match, just display title
          }
           
          // Indicate lyric match if title doesn't match
          if (!song.title.toLowerCase().includes(query) && song.lyrics && song.lyrics.toLowerCase().includes(query)) {
              displayHTML += " <small style='opacity:0.7'><i>(Lyrics match)</i></small>";
          }
  
          item.innerHTML = displayHTML;
          item.dataset.file = song.file; // Store filename
  
          item.addEventListener("click", function () {
            // Navigate to the song
            window.location.href = `webchord.cgi?chordpro=${encodeURIComponent(song.file)}`;
          });
  
          songResultsContainer.appendChild(item);
        });
  
        songResultsContainer.classList.add("show");
      }
  
      // Event Listeners for Input
      songSearchInput.addEventListener("input", function () {
        filterSongs(this.value);
      });
      
      songSearchInput.addEventListener("focus", function() {
        // Optional: Trigger search on focus?
      });
  
      songSearchInput.addEventListener("keydown", function (e) {
        let x = songResultsContainer.getElementsByTagName("div");
        if (e.keyCode === 40) { // Arrow Down
          currentFocus++;
          addActive(x);
        } else if (e.keyCode === 38) { // Arrow Up
          currentFocus--;
          addActive(x);
        } else if (e.keyCode === 13) { // Enter
          e.preventDefault();
          if (currentFocus > -1) {
            if (x) x[currentFocus].click();
          } else if (x && x.length > 0) {
               x[0].click();
          }
        }
      });

      function addActive(x) {
        if (!x) return false;
        removeActive(x);
        if (currentFocus >= x.length) currentFocus = 0;
        if (currentFocus < 0) currentFocus = (x.length - 1);
        x[currentFocus].classList.add("active");
        x[currentFocus].scrollIntoView({block: "nearest"});
      }
  
      function removeActive(x) {
        for (let i = 0; i < x.length; i++) {
          x[i].classList.remove("active");
        }
      }
  }

  // Iterate all found inputs and init
  searchInputs.forEach(input => {
      // Find sibling container
      // index.php structure: input + div.autocomplete-results
      // site-functions.php structure: input + div.autocomplete-results
      // Using parentNode is safest if they are siblings
      const container = input.parentNode.querySelector(".autocomplete-results");
      if (container) {
          initAutocomplete(input, container);
      }
  });

  // Global close listener
  function closeAllLists(elmnt) {
    const items = document.getElementsByClassName("autocomplete-results");
    for (let i = 0; i < items.length; i++) {
        // If clicked element is NOT the input associated with this list...
        // But we don't know which input is associated easily here without map.
        // Simplified: If clicked element is not an input and not the list itself
        if (elmnt.classList && (elmnt.classList.contains("song-search-input") || elmnt.id === "song-search" || elmnt.id === "footer-song-search")) {
             // Let that input handle its own list logic (or keep it open)
             // But we should close OTHERS?
             // For now, close all except if we are typing in one.
             // Actually, input event opens it.
        } else {
           items[i].classList.remove("show");
        }
    }
  }

  document.addEventListener("click", function (e) {
    // If click is inside an input, initAutocomplete handles it (or rather input event).
    // If click is outside, close all.
    // If click is inside a list item, that item handles it.
    
    // Check if target is an input
    const isInput = e.target.classList.contains("song-search-input") || e.target.id === "song-search" || e.target.id === "footer-song-search";
    if (!isInput) {
        closeAllLists(e.target);
    }
  });

  // Add event listener for the "Next Song" button
  const nextSongButton = document.getElementById("next-song-btn");
  if (nextSongButton) {
    nextSongButton.addEventListener("click", function () {
      goToNextSong();
    });

    // Conditionally show the button only if there is a next song.
    if (
      typeof setlistSongs !== "undefined" &&
      typeof currentSongIndex !== "undefined" &&
      currentSongIndex + 1 < setlistSongs.length
    ) {
      // Make sure the next song in the array is not null
      if (setlistSongs[currentSongIndex + 1]) {
        nextSongButton.style.display = "block"; // Or "inline-block"
      }
    }
  }

  // Keyboard accelerators for Next (N) and Previous (P) song in a setlist.
  // Registered independently of the audio player so they work even on songs without audio.
  document.addEventListener("keydown", function (e) {
    const targetTagName = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
    if (
      targetTagName === "input" ||
      targetTagName === "textarea" ||
      targetTagName === "select" ||
      (e.target && e.target.isContentEditable)
    ) {
      return;
    }

    if (e.ctrlKey || e.altKey || e.metaKey) {
      return;
    }

    if (e.code === KEY_N) {
      e.preventDefault();
      if (!navigateToNextSong() && typeof showToast === "function") {
        showToast("No next song");
      }
    } else if (e.code === KEY_P) {
      e.preventDefault();
      if (!navigateToPrevSong() && typeof showToast === "function") {
        showToast("No previous song");
      }
    }
  });
});

// Custom Logic for Two-Column Scrolling
(function () {
  // We need to override or augment the scrolling logic because we are now
  // scrolling an inner div (#lyrics-scroller) via margin-top to achieve the
  // "flow up" effect in a fixed-height container, rather than scrolling the window.

  // State for our custom scroller
  let currentScrollY = 0; // Represents pixels scrolled DOWN (negative margin)

  function getScroller() {
    return document.getElementById("lyrics-scroller");
  }

  function getContainer() {
    return document.getElementById("song");
  }

  // Re-implement Fit Content to work with the new structure, automatically
  // choosing 3 columns over 2 when 2 columns must shrink and 3 columns
  // allows a larger font size without horizontal overflow.
  window.fitSongContent = function() {
    const scroller = getScroller();
    const container = getContainer();
    if (!scroller || !container) return;

    // Reset styles
    scroller.style.fontSize = "";
    scroller.style.removeProperty("--lyrics-font-size");

    // We only resize if we are in desktop/fixed-height mode
    if (window.getComputedStyle(container).height === 'auto') return;

    // Use requestAnimationFrame to ensure layout is complete
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        performFit();
      });
    });

    function performFit() {
      const sampleEl = scroller.querySelector(".lyrics, .lyrics_chorus, .lyrics_tab, .lyrics_chorus_tab") || scroller;
      const baseFontSize = parseFloat(window.getComputedStyle(sampleEl).fontSize) || 18;
      const minFontSize = 8;
      const maxIterations = 60;

      // Check if content actually overflows
      function hasOverflow() {
        // Force reflow
        const _ = scroller.offsetHeight;

        // Vertical overflow: content taller than its container
        if (scroller.scrollHeight > scroller.clientHeight + 2) return true;

        // Horizontal overflow: content wider than its container or columns
        if (scroller.scrollWidth > scroller.clientWidth + 2) return true;
        const cols = scroller.querySelectorAll(".lyrics-column");
        for (let i = 0; i < cols.length; i++) {
          if (cols[i].scrollWidth > cols[i].clientWidth + 2) return true;
        }
        return false;
      }

      function fitCurrentLayout() {
        scroller.style.fontSize = "";
        scroller.style.removeProperty("--lyrics-font-size");
        let fontSize = baseFontSize;
        let iterations = 0;
        while (hasOverflow() && fontSize > minFontSize && iterations < maxIterations) {
          fontSize = Math.max(minFontSize, fontSize - 0.5);
          scroller.style.setProperty("--lyrics-font-size", `${fontSize}px`);
          scroller.style.fontSize = `${fontSize}px`;
          iterations++;
        }
        return fontSize;
      }

      // First try 2 columns
      if (scroller.querySelectorAll(".lyrics-column").length !== 2) {
        window.splitLyricsIntoColumns(2);
      }
      const fontSize2 = fitCurrentLayout();

      // If 2 columns had to shrink, check whether 3 columns yields a larger font size
      if (fontSize2 < baseFontSize) {
        window.splitLyricsIntoColumns(3);
        const fontSize3 = fitCurrentLayout();
        if (fontSize3 <= fontSize2) {
          window.splitLyricsIntoColumns(2);
          fitCurrentLayout();
        }
      }
    }
  };

  // Split lyrics into N height-balanced columns (default 2)
  window.splitLyricsIntoColumns = function(numColumns = 2) {
    const scroller = getScroller();
    if (!scroller) return;

    const targetCols = Math.max(2, Math.min(3, numColumns || 2));
    const existingCols = scroller.querySelectorAll('.lyrics-column');
    if (existingCols.length === targetCols) return;

    // Unwrap existing columns if re-splitting
    if (existingCols.length > 0) {
      const fragment = document.createDocumentFragment();
      existingCols.forEach(col => {
        while (col.firstChild) {
          fragment.appendChild(col.firstChild);
        }
      });
      scroller.innerHTML = '';
      scroller.appendChild(fragment);
    }

    // Remove leading/trailing BR tags from scroller first
    while (scroller.firstChild && scroller.firstChild.tagName === 'BR') {
      scroller.removeChild(scroller.firstChild);
    }
    while (scroller.lastChild && scroller.lastChild.tagName === 'BR') {
      scroller.removeChild(scroller.lastChild);
    }

    const children = Array.from(scroller.children);
    if (children.length === 0) return;

    // Create column containers
    const columns = [];
    for (let i = 0; i < targetCols; i++) {
      const col = document.createElement('div');
      col.className = 'lyrics-column' + (i === 0 ? ' lyrics-column-left' : i === targetCols - 1 ? ' lyrics-column-right' : ' lyrics-column-middle');
      columns.push(col);
    }

    // Measure each element's rendered height in the first column
    children.forEach(child => columns[0].appendChild(child));
    scroller.innerHTML = '';
    columns.forEach(col => scroller.appendChild(col));

    const heights = children.map(child => child.offsetHeight);
    const totalHeight = heights.reduce((sum, h) => sum + h, 0);
    const targetPerCol = totalHeight / targetCols;

    // Partition children sequentially into targetCols height-balanced buckets
    columns.forEach(col => { col.innerHTML = ''; });
    let colIdx = 0;
    let currentColHeight = 0;

    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      const h = heights[i];
      const remainingItems = children.length - i;
      const remainingCols = targetCols - colIdx;

      if (
        colIdx < targetCols - 1 &&
        columns[colIdx].children.length > 0 &&
        remainingItems > remainingCols - 1
      ) {
        const diffStay = Math.abs((currentColHeight + h) - targetPerCol);
        const diffNext = Math.abs(currentColHeight - targetPerCol);
        if (currentColHeight >= targetPerCol || diffNext < diffStay) {
          colIdx++;
          currentColHeight = 0;
        }
      }

      columns[colIdx].appendChild(child);
      currentColHeight += h;
    }

    // Remove leading/trailing BR tags from all columns to ensure clean top alignment
    function trimBRs(column) {
      while (column.firstChild && column.firstChild.tagName === 'BR') {
        column.removeChild(column.firstChild);
      }
      while (column.lastChild && column.lastChild.tagName === 'BR') {
        column.removeChild(column.lastChild);
      }
    }

    columns.forEach(trimBRs);
  };

  // Header collapse/expand toggle for song page
  function initHeaderCollapse() {
    const heading = document.getElementById("heading");
    const btn = document.getElementById("header-collapse-btn");
    if (!heading || !btn) return;

    const STORAGE_KEY = "songbook_header_collapsed";
    function applyState(collapsed) {
      heading.classList.toggle("header-collapsed", collapsed);
      btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
      btn.setAttribute("aria-label", collapsed ? "Expand header" : "Collapse header");
      btn.setAttribute("title", collapsed ? "Expand header" : "Collapse header");
      btn.innerHTML = collapsed ? "&#9660;" : "&#9650;";
    }

    let initialCollapsed = false;
    try {
      initialCollapsed = localStorage.getItem(STORAGE_KEY) === "true";
    } catch (_) {}
    applyState(initialCollapsed);

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const nextCollapsed = !heading.classList.contains("header-collapsed");
      applyState(nextCollapsed);
      try {
        localStorage.setItem(STORAGE_KEY, nextCollapsed ? "true" : "false");
      } catch (_) {}
      window.fitSongContent();
    });
  }

  let resizeFitTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeFitTimer);
    resizeFitTimer = setTimeout(() => {
      window.fitSongContent();
    }, 100);
  });

  // Hide parent framework copyright/search footer on the song page by default,
  // and wire #footer-toggle-btn to expand/collapse it on demand.
  function syncParentFooterVisibility() {
    try {
      if (window.parent === window || !window.parent.document) return;
      const parentFooter = window.parent.document.querySelector("footer.copyright");
      const parentAppContainer = window.parent.document.querySelector(".app-container");
      if (!parentFooter) return;
      const isSongPage = document.body && document.body.classList.contains("song-page");
      if (!isSongPage) {
        parentFooter.style.display = "";
        if (parentAppContainer) {
          parentAppContainer.style.removeProperty("--footer-height");
        }
        return;
      }

      const toggleBtn = document.getElementById("footer-toggle-btn");
      const songContainer = document.getElementById("song");
      function applyFooterState(expanded) {
        parentFooter.style.display = expanded ? "" : "none";
        if (parentAppContainer) {
          if (expanded) {
            parentAppContainer.style.removeProperty("--footer-height");
          } else {
            parentAppContainer.style.setProperty("--footer-height", "0px");
          }
        }
        let overlap = 0;
        if (expanded) {
          const footerRect = parentFooter.getBoundingClientRect();
          const frameRect = window.frameElement ? window.frameElement.getBoundingClientRect() : null;
          overlap = frameRect
            ? Math.max(0, Math.ceil(frameRect.bottom - footerRect.top))
            : (parentFooter.offsetHeight || 75);
        }
        if (songContainer) {
          songContainer.style.paddingBottom = (overlap + 6) + "px";
        }
        if (toggleBtn) {
          toggleBtn.hidden = false;
          toggleBtn.style.bottom = overlap + "px";
          toggleBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
          toggleBtn.setAttribute("aria-label", expanded ? "Hide search and copyright footer" : "Show search and copyright footer");
          toggleBtn.setAttribute("title", expanded ? "Hide search & copyright footer" : "Show search & copyright footer");
          toggleBtn.innerHTML = expanded ? "&#9660; Hide" : "&#9650; Search";
        }
      }

      // Default closed on song page
      applyFooterState(false);

      if (toggleBtn) {
        toggleBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const isCurrentlyExpanded = parentFooter.style.display !== "none";
          applyFooterState(!isCurrentlyExpanded);
          window.fitSongContent();
        });
      }
    } catch (_) {}
  }

  // Call split function first, then init header collapse and fit content
  window.addEventListener("DOMContentLoaded", () => {
    syncParentFooterVisibility();
    initHeaderCollapse();
    window.splitLyricsIntoColumns();
    window.fitSongContent();

    if (document.body && document.body.classList.contains("song-page")) {
      window.addEventListener("pagehide", () => {
        try {
          if (window.parent !== window && window.parent.document) {
            const parentFooter = window.parent.document.querySelector("footer.copyright");
            const parentAppContainer = window.parent.document.querySelector(".app-container");
            if (parentFooter) parentFooter.style.display = "";
            if (parentAppContainer) parentAppContainer.style.removeProperty("--footer-height");
          }
        } catch (_) {}
      });
    }

    // Check if we should autoplay (when accessed via direct link)
    const urlParams = new URLSearchParams(window.location.search);
    const inIframe = window.self !== window.top;
    
    const autoplayEnabled = getCookie("songbook_autoplay") !== "false";
    
    // Set checkbox state and listener
    const autoplayToggle = document.getElementById('autoplay_toggle');
    if (autoplayToggle) {
        autoplayToggle.checked = autoplayEnabled;
        autoplayToggle.addEventListener('change', (e) => {
            const isEnabled = e.target.checked;
            setCookie("songbook_autoplay", isEnabled ? "true" : "false", 365);
            const audio = document.querySelector('audio');
            if (audio) {
                if (isEnabled) {
                    audio.play().catch(err => console.log('Play prevented by browser:', err));
                } else {
                    audio.pause();
                }
            }
        });
    }

    // Autoplay if we have a chordpro parameter and autoplay is enabled
    if (autoplayEnabled && urlParams.has('chordpro')) {
      const audio = document.querySelector('audio');
      if (audio) {
        audio.muted = false;

        // Robust Autoplay Logic
        const attemptPlay = () => {
          audio.muted = false;
          const playPromise = audio.play();
          if (playPromise !== undefined) {
            playPromise.then(_ => {
              // Autoplay started with sound!
            }).catch(error => {
              console.log('Autoplay prevented by browser policy:', error);
              
              // Do NOT play muted as a fallback. Silent playback advances the track
              // invisibly and leaves audio.muted = true, causing manual play to be silent.
              audio.muted = false;
              audio.pause();
              audio.currentTime = 0;

              let interactionHandled = false;
              const removeInteractionListeners = () => {
                ['click', 'keydown', 'pointerdown', 'touchstart'].forEach(e => {
                  document.removeEventListener(e, playOnInteraction, true);
                  window.removeEventListener(e, playOnInteraction, true);
                });
              };

              // Fallback: Start playback on first interaction
              const playOnInteraction = (e) => {
                if (interactionHandled) return;
                // Ignore modifier keys
                if (e.type === 'keydown' && (e.ctrlKey || e.altKey || e.metaKey)) return;

                interactionHandled = true;
                removeInteractionListeners();
                audio.muted = false;
                audio.play().catch(err => console.log('Interaction play failed:', err));
              };

              // If the user clicks the native audio controls play button directly
              audio.addEventListener('play', () => {
                audio.muted = false;
                interactionHandled = true;
                removeInteractionListeners();
              }, { once: true });

              // Listen for any user interaction
              ['click', 'keydown', 'pointerdown', 'touchstart'].forEach(e => {
                document.addEventListener(e, playOnInteraction, { once: true, capture: true });
                window.addEventListener(e, playOnInteraction, { once: true, capture: true });
              });
            });
          }
        };

        if (audio.readyState >= 2) {
          attemptPlay();
        } else {
          audio.addEventListener('canplay', attemptPlay, { once: true });
          audio.addEventListener('loadedmetadata', () => {
            if (audio.paused && !audio.currentTime) attemptPlay();
          }, { once: true });
        }
      }
    }
  
    // Update URL in Parent Window
    if (inIframe) {
      try {
        let songPath = window.location.pathname + window.location.search;
        
        // Strip out any ?url= or &url= parameters from the query string to keep it clean
        if (window.location.search) {
          const params = new URLSearchParams(window.location.search);
          params.delete('url');
          const newSearch = params.toString();
          songPath = window.location.pathname + (newSearch ? '?' + newSearch : '');
        }

        // We expect songPath to look like /songbook/webchord.cgi?chordpro=...
        // and we want parent URL to look like /songs/webchord.cgi?chordpro=...
        // If path doesn't contain /songbook/, fallback to simple replace or just append
        let parentPath = songPath.replace('/songbook/', '/songs/');
        
        // Safety check: if replace didn't do anything (maybe path is different), 
        // ensure we start with /songs/ if strictly songbook content
        if (parentPath === songPath && songPath.includes('webchord.cgi')) {
             parentPath = '/songs' + songPath;
        }

        // Normalize /songs/index.php to just /songs
        if (parentPath === '/songs/index.php') {
          parentPath = '/songs';
        }

        window.top.history.replaceState(null, '', parentPath);
      } catch (e) {
        // Cross-origin, can't update parent URL
        console.log('Could not update parent URL:', e);
      }
    }
  });
  
  let resizeTimeout;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimeout);
    resizeTimeout = setTimeout(() => {
      window.splitLyricsIntoColumns();
      window.fitSongContent();
    }, 100);
  });
})();

// Theme Manager
(function () {
  const getStoredTheme = () => localStorage.getItem('theme');
  const setStoredTheme = theme => localStorage.setItem('theme', theme);

  const getPreferredTheme = () => {
    const storedTheme = getStoredTheme();
    if (storedTheme) {
      return storedTheme;
    }
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  };

  const setTheme = theme => {
    if (theme === 'auto') {
      document.documentElement.removeAttribute('data-theme');
      localStorage.removeItem('theme');
    } else {
      document.documentElement.setAttribute('data-theme', theme);
      setStoredTheme(theme);
    }
  };

  const applyTheme = () => {
    const theme = getPreferredTheme();
    // Start with data-theme set based on preference to avoid flash
    // But if auto, we want to remove data-theme or set it to match system?
    // songbook.css uses @media (prefers-color-scheme: light) for light mode.
    // Default is dark.
    // So if system is light, we need data-theme="light" OR rely on media query.
    // However, if manual override is 'dark', we need data-theme="dark".
    // If manual override is 'light', we need data-theme="light".
    // If auto (no override), we remove data-theme and let CSS handle it.
    
    const stored = getStoredTheme();
    if (stored) {
      document.documentElement.setAttribute('data-theme', stored);
    } else {
      // Auto mode: Remove attribute and let CSS media queries work.
      // EXCEPT: The previous logic forced data-theme="light" if system was light. 
      // This suggests the CSS might rely on data-theme="light" for light mode?
      // Let's check songbook.css.
      // [data-theme="light"] .class { ... }
      // @media (prefers-color-scheme: light) { :root { ... } }
      // So CSS handles variables via media query.
      // But specific overrides like `.chords` color use `[data-theme="light"]`.
      // So we MUST set data-theme="light" if system is light, even in auto mode, 
      // OR ensure the CSS selectors use :root:not([data-theme="dark"])?
      // No, the previous JS did: if (systemLight) setAttribute('data-theme', 'light').
      // So I should preserve that behavior for Auto mode.
      
      if (window.matchMedia('(prefers-color-scheme: light)').matches) {
        document.documentElement.setAttribute('data-theme', 'light');
      } else {
        document.documentElement.removeAttribute('data-theme');
      }
    }
  };

  applyTheme();

  // Listen for system changes
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyTheme);

  // Listen for theme changes from parent window (iframe embedding)
  window.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'themeChange' && event.data.theme) {
      setTheme(event.data.theme);
    }
  });

  // Expose toggle function
  window.toggleTheme = () => {
    const current = document.documentElement.getAttribute('data-theme') || 
                   (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    const next = current === 'light' ? 'dark' : 'light';
    setTheme(next);
  };
})();


// Toast Notification Function
function showToast(message) {
  let toast = document.getElementById("toast-notification");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "toast-notification";
    toast.className = "toast";
    document.body.appendChild(toast);
  }
  toast.innerText = message;
  toast.classList.add("show");
  setTimeout(function(){ toast.classList.remove("show"); }, 3000);
}

// Copy Link Function
window.copyCurrentUrlToClipboard = function() {
  // Check if we're in an iframe
  const inIframe = window.self !== window.top;
  
  let url;
  if (inIframe) {
    // Get the current iframe URL
    const iframeUrl = window.location.href;
    
    // Extract the songbook path (e.g., /songbook/webchord.cgi?chordpro=American+Girl.pro)
    const songbookPath = iframeUrl.replace(/^.*\/songbook\//, '/songbook/');
    
    // Construct the parent URL: /songs/webchord.cgi?chordpro=...
    const parentPath = songbookPath.replace('/songbook/', '/songs/');
    
    // Get the parent's origin
    try {
      url = window.top.location.origin + parentPath;
    } catch (e) {
      // Cross-origin, use current origin
      url = window.location.origin + parentPath;
    }
  } else {
    // Not in iframe, use current URL
    url = window.location.href;
  }
  
  // Copy to clipboard
  if (navigator.clipboard) {
    navigator.clipboard.writeText(url).then(() => {
      showToast("Link copied to clipboard!");
    }).catch(err => {
      console.error('Failed to copy: ', err);
      prompt("Copy this link:", url);
    });
  } else {
    // Fallback for older browsers
    const textArea = document.createElement("textarea");
    textArea.value = url;
    document.body.appendChild(textArea);
    textArea.select();
    try {
      document.execCommand('copy');
      showToast("Link copied to clipboard!");
    } catch (err) {
      prompt("Copy this link:", url);
    }
    document.body.removeChild(textArea);
  }
};

window.closeAudioOptionsMenu = function() {
  const btn = document.getElementById("audio-options-btn");
  const menu = document.getElementById("audio-options-menu");
  if (menu) menu.hidden = true;
  if (btn) btn.setAttribute("aria-expanded", "false");
};

document.addEventListener("DOMContentLoaded", function () {
  const btn = document.getElementById("audio-options-btn");
  const menu = document.getElementById("audio-options-menu");
  if (!btn || !menu) return;

  btn.addEventListener("click", function (e) {
    e.stopPropagation();
    const isOpen = !menu.hidden;
    menu.hidden = isOpen;
    btn.setAttribute("aria-expanded", String(!isOpen));
  });

  document.addEventListener("click", function (e) {
    if (!menu.hidden && !e.target.closest(".audio-options-dropdown")) {
      window.closeAudioOptionsMenu();
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !menu.hidden) {
      window.closeAudioOptionsMenu();
      btn.focus();
    }
  });
});

// ============================================================================
// Musical Key Transposition & Real-Time Inline Audio Pitch Shifting
// (Matches OpenSongBook ChordTransposer & AudioPitch behavior)
// ============================================================================
const SongbookTransposer = (function () {
  const sharpNotes = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const flatNotes = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

  const majorKeyNames = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
  const minorKeyNames = ["Cm", "C#m", "Dm", "Ebm", "Em", "Fm", "F#m", "Gm", "G#m", "Am", "Bbm", "Bm"];

  const flatMajorPitchClasses = new Set([1, 3, 5, 8, 10]);
  const flatMinorPitchClasses = new Set([0, 2, 3, 5, 7, 10]);

  const keyRegex = /^([A-Ga-g])([#b\u266f\u266d]?)\s*(m|min|minor|mi|-|maj|major)?$/;
  const rootPrefixRegex = /^([A-G])([#b\u266f\u266d]?)(.*)$/;
  const trailingSlashBassRegex = /^(.*)\/([A-G][#b\u266f\u266d]?)$/;
  const validQualityRegex = /^(?:maj|min|m|M|dim|aug|sus|add|no|[0-9+\-\u00b0\u00f8\u0394^*/()b#\u266f\u266d])+$/;
  const tokenSplitRegex = /(\s+|[|,])/;

  function normalizeSemitones(semitones) {
    return ((semitones % 12) + 12) % 12;
  }

  function noteToPitchClass(letter, accidental) {
    if (!letter) return null;
    const naturals = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const base = naturals[letter.toUpperCase()];
    if (base === undefined) return null;
    let offset = 0;
    if (accidental === "#" || accidental === "\u266f") {
      offset = 1;
    } else if (accidental === "b" || accidental === "\u266d") {
      offset = -1;
    } else if (accidental && accidental !== "") {
      return null;
    }
    return (base + offset + 12) % 12;
  }

  function pitchClassToNote(pitchClass, useFlats) {
    const idx = normalizeSemitones(pitchClass);
    return useFlats ? flatNotes[idx] : sharpNotes[idx];
  }

  function parseKey(rawKey) {
    if (!rawKey) return null;
    const trimmed = String(rawKey).trim();
    if (!trimmed) return null;
    const match = keyRegex.exec(trimmed);
    if (!match) return null;
    const pitchClass = noteToPitchClass(match[1], match[2] || "");
    if (pitchClass === null) return null;
    const mode = (match[3] || "").toLowerCase();
    const isMinor =
      mode === "m" || mode === "min" || mode === "minor" || mode === "mi" || mode === "-";
    return { pitchClass, isMinor };
  }

  function transposeKeyName(rawKey, semitones) {
    const shift = normalizeSemitones(semitones);
    const trimmed = String(rawKey || "").trim();
    if (shift === 0 && trimmed.length > 0) {
      return trimmed;
    }
    const base = parseKey(trimmed) || { pitchClass: 0, isMinor: false };
    const targetPitch = (base.pitchClass + shift) % 12;
    return base.isMinor ? minorKeyNames[targetPitch] : majorKeyNames[targetPitch];
  }

  function shouldUseFlatsForKey(keyName) {
    const parsed = parseKey(keyName);
    if (!parsed) return false;
    return parsed.isMinor
      ? flatMinorPitchClasses.has(parsed.pitchClass)
      : flatMajorPitchClasses.has(parsed.pitchClass);
  }

  function shortestSignedSemitones(semitones) {
    const mod = normalizeSemitones(semitones);
    return mod > 6 ? mod - 12 : mod;
  }

  function semitonesToPitchMultiplier(semitones) {
    return Math.min(2.0, Math.max(0.5, Math.pow(2.0, semitones / 12.0)));
  }

  function resolveAudioPitchSemitones(baseKey, audioKey, transposeSemitones) {
    const shift = normalizeSemitones(transposeSemitones);
    const trimmedBase = String(baseKey || "").trim();
    const effectiveKey = shift === 0 ? trimmedBase : transposeKeyName(trimmedBase, shift);
    const originKey = String(audioKey || "").trim() || trimmedBase;
    const effectiveParsed = parseKey(effectiveKey);
    const originParsed = parseKey(originKey);
    if (effectiveParsed && originParsed) {
      return shortestSignedSemitones(effectiveParsed.pitchClass - originParsed.pitchClass);
    }
    return shortestSignedSemitones(shift);
  }

  function isValidChordQuality(quality) {
    if (!quality) return true;
    return validQualityRegex.test(quality);
  }

  function transposeCoreChord(token, shift, useFlats) {
    let mainPart = token;
    let slashBass = null;

    const slashMatch = trailingSlashBassRegex.exec(token);
    if (slashMatch) {
      mainPart = slashMatch[1];
      slashBass = slashMatch[2];
    }

    const rootMatch = rootPrefixRegex.exec(mainPart);
    if (!rootMatch) return null;
    const rootLetter = rootMatch[1];
    const rootAcc = rootMatch[2] || "";
    const quality = rootMatch[3] || "";

    if (!isValidChordQuality(quality)) return null;

    const rootPitch = noteToPitchClass(rootLetter, rootAcc);
    if (rootPitch === null) return null;
    const newRoot = pitchClassToNote((rootPitch + shift) % 12, useFlats);

    let newBass = "";
    if (slashBass !== null) {
      const bassLetter = slashBass.charAt(0);
      const bassAcc = slashBass.substring(1);
      const bassPitch = noteToPitchClass(bassLetter, bassAcc);
      if (bassPitch === null) return null;
      newBass = "/" + pitchClassToNote((bassPitch + shift) % 12, useFlats);
    }

    return newRoot + quality + newBass;
  }

  function transposeSingleChordToken(token, shift, useFlats) {
    if (!token) return token;
    if (token.length >= 3 && token.startsWith("(") && token.endsWith(")")) {
      const inner = token.substring(1, token.length - 1);
      if (inner.indexOf("(") === -1 && inner.indexOf(")") === -1) {
        const transposedInner = transposeCoreChord(inner, shift, useFlats);
        if (transposedInner !== null) {
          return "(" + transposedInner + ")";
        }
      }
    }
    const transposed = transposeCoreChord(token, shift, useFlats);
    return transposed !== null ? transposed : token;
  }

  function transposeBracketContent(content, semitones, useFlats) {
    const shift = normalizeSemitones(semitones);
    if (shift === 0 || !content) return content;

    const parts = content.split(tokenSplitRegex);
    let out = "";
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;
      if (i % 2 === 1) {
        // Delimiter captured by tokenSplitRegex
        out += part;
      } else {
        out += transposeSingleChordToken(part, shift, useFlats);
      }
    }
    return out;
  }

  return {
    majorKeyNames,
    minorKeyNames,
    normalizeSemitones,
    parseKey,
    transposeKeyName,
    shouldUseFlatsForKey,
    shortestSignedSemitones,
    semitonesToPitchMultiplier,
    resolveAudioPitchSemitones,
    transposeBracketContent
  };
})();

if (typeof window !== "undefined") {
  window.SongbookTransposer = SongbookTransposer;
}

(function () {
  let audioCtx = null;
  let mediaSourceNode = null;
  let pitchWorkletNode = null;
  let scriptFallbackNode = null;
  let fallbackEngine = null;
  let graphInitPromise = null;
  let desiredSemitones = 0;
  let resumeListenersAttached = false;

  function resolveWorkletScriptUrl() {
    const scriptTag = document.querySelector('script[src*="pitch-shifter-worklet.js"]');
    if (scriptTag && scriptTag.src) {
      return scriptTag.src;
    }
    return "/songbook/pitch-shifter-worklet.js";
  }

  function resumeAudioContextIfNeeded() {
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
  }

  function attachContextResumeListeners(audioEl) {
    if (resumeListenersAttached) return;
    resumeListenersAttached = true;

    if (audioEl) {
      audioEl.addEventListener("play", resumeAudioContextIfNeeded);
      audioEl.addEventListener("playing", resumeAudioContextIfNeeded);
    }
    ["click", "keydown", "pointerdown", "touchstart", "change"].forEach((evt) => {
      document.addEventListener(evt, resumeAudioContextIfNeeded, { passive: true });
    });
  }

  function pushSemitonesToActiveNode(semitones) {
    if (pitchWorkletNode) {
      pitchWorkletNode.port.postMessage({ type: "setSemitones", semitones });
    } else if (fallbackEngine) {
      fallbackEngine.setSemitones(semitones);
    }
  }

  function ensurePitchGraphInitialized(audioEl) {
    if (!audioEl) return Promise.resolve(false);
    if (graphInitPromise) {
      resumeAudioContextIfNeeded();
      return graphInitPromise;
    }

    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) {
      console.warn("Web Audio API not supported; inline pitch shifting unavailable.");
      return Promise.resolve(false);
    }

    graphInitPromise = (async () => {
      try {
        try {
          audioCtx = new AudioContextCtor({ latencyHint: "playback" });
        } catch (_) {
          audioCtx = new AudioContextCtor();
        }
        attachContextResumeListeners(audioEl);
        resumeAudioContextIfNeeded();

        let useWorklet = false;
        if (audioCtx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
          try {
            await audioCtx.audioWorklet.addModule(resolveWorkletScriptUrl());
            useWorklet = true;
          } catch (workletErr) {
            console.warn("AudioWorklet unavailable, falling back to ScriptProcessor:", workletErr);
          }
        }

        // Create MediaElementSource synchronously right when connecting destination
        mediaSourceNode = audioCtx.createMediaElementSource(audioEl);

        if (useWorklet) {
          pitchWorkletNode = new AudioWorkletNode(audioCtx, "songbook-pitch-shifter", {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
            processorOptions: { semitones: desiredSemitones }
          });
          mediaSourceNode.connect(pitchWorkletNode);
          pitchWorkletNode.connect(audioCtx.destination);
        } else if (
          typeof window.WsolaPitchShifterEngine === "function" &&
          typeof audioCtx.createScriptProcessor === "function"
        ) {
          fallbackEngine = new window.WsolaPitchShifterEngine(audioCtx.sampleRate);
          fallbackEngine.setSemitones(desiredSemitones);
          fallbackEngine.currentPitch = fallbackEngine.targetPitch;

          scriptFallbackNode = audioCtx.createScriptProcessor(1024, 2, 2);
          scriptFallbackNode.onaudioprocess = function (audioEvent) {
            const inBuf = audioEvent.inputBuffer;
            const outBuf = audioEvent.outputBuffer;
            const inL = inBuf.numberOfChannels > 0 ? inBuf.getChannelData(0) : null;
            const inR = inBuf.numberOfChannels > 1 ? inBuf.getChannelData(1) : inL;
            const outL = outBuf.getChannelData(0);
            const outR = outBuf.numberOfChannels > 1 ? outBuf.getChannelData(1) : null;
            fallbackEngine.processBlock(inL, inR, outL, outR, outBuf.length);
          };
          mediaSourceNode.connect(scriptFallbackNode);
          scriptFallbackNode.connect(audioCtx.destination);
        } else {
          // Safe passthrough if neither DSP processor could be created
          mediaSourceNode.connect(audioCtx.destination);
          return false;
        }

        pushSemitonesToActiveNode(desiredSemitones);
        resumeAudioContextIfNeeded();
        return true;
      } catch (err) {
        console.error("Failed to initialize inline audio pitch shifter:", err);
        if (mediaSourceNode && audioCtx) {
          try {
            mediaSourceNode.connect(audioCtx.destination);
          } catch (_) {}
        }
        return false;
      }
    })();

    return graphInitPromise;
  }

  function setAudioPitchSemitones(audioEl, semitones) {
    desiredSemitones = semitones;
    if (!audioEl) return;

    // Preserve native zero-overhead audio path until non-zero pitch shift is requested
    if (semitones === 0 && !graphInitPromise) {
      return;
    }

    if (pitchWorkletNode || fallbackEngine) {
      pushSemitonesToActiveNode(semitones);
      resumeAudioContextIfNeeded();
    } else {
      ensurePitchGraphInitialized(audioEl);
    }
  }

  function syncUrlWithKeySelection(keySelect, shift, targetKeyName) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("url");
      if (shift === 0) {
        url.searchParams.delete("key");
        url.searchParams.delete("transpose");
      } else if (targetKeyName && SongbookTransposer.parseKey(targetKeyName)) {
        url.searchParams.set("key", targetKeyName);
        url.searchParams.delete("transpose");
      } else {
        url.searchParams.set("transpose", String(SongbookTransposer.shortestSignedSemitones(shift)));
        url.searchParams.delete("key");
      }

      const nextRel = url.pathname + (url.search ? url.search : "");
      window.history.replaceState(null, "", nextRel);

      if (window.self !== window.top) {
        let parentPath = nextRel.replace("/songbook/", "/songs/");
        if (parentPath === nextRel && nextRel.includes("webchord.cgi")) {
          parentPath = "/songs" + nextRel;
        }
        window.top.history.replaceState(null, "", parentPath);
      }
    } catch (_) {
      // Ignore cross-origin history errors
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    const keySelect = document.getElementById("key-select");
    if (!keySelect) return;

    const audioEl = document.getElementById("song_audio_player");
    const baseKey = (keySelect.getAttribute("data-base-key") || "").trim();
    const audioKey = (keySelect.getAttribute("data-audio-key") || "").trim();
    const parsedBase = SongbookTransposer.parseKey(baseKey);
    const origOption = keySelect.querySelector('option[value="0"]');
    const origBaseLabel = origOption
      ? origOption.getAttribute("data-key-name") || baseKey || "Unknown"
      : baseKey || "Unknown";

    function applyTransposition(rawDelta, options) {
      const opts = options || {};
      const shift = SongbookTransposer.normalizeSemitones(Number(rawDelta) || 0);
      keySelect.value = String(shift);

      const targetKey = parsedBase
        ? (shift === 0 ? baseKey : SongbookTransposer.transposeKeyName(baseKey, shift))
        : origBaseLabel;
      const useFlats = parsedBase ? SongbookTransposer.shouldUseFlatsForKey(targetKey) : false;

      // Update original option label so closed state stays compact ("D") while transposed menu shows "D (Original)"
      if (origOption) {
        origOption.textContent = shift === 0 ? origBaseLabel : origBaseLabel + " (Original)";
      }
      keySelect.classList.toggle("is-transposed", shift !== 0);

      // Dynamically transpose all non-tab chord cells from their lossless original chord text
      const chordCells = document.querySelectorAll("td[data-orig-chord]");
      for (let i = 0; i < chordCells.length; i++) {
        const td = chordCells[i];
        const origChord = td.getAttribute("data-orig-chord") || "";
        const transposed =
          shift === 0
            ? origChord
            : SongbookTransposer.transposeBracketContent(origChord, shift, useFlats);
        const formatted = transposed.replace(/ /g, "\u00A0");
        const boldChild = td.querySelector("b");
        if (boldChild) {
          boldChild.textContent = formatted;
        } else {
          td.textContent = formatted;
        }
      }

      if (typeof window.fitSongContent === "function") {
        window.fitSongContent();
      }

      // Compute signed semitone offset relative to native audio key (supports {audiokey:...})
      const audioPitchSemitones = SongbookTransposer.resolveAudioPitchSemitones(
        baseKey,
        audioKey,
        shift
      );
      setAudioPitchSemitones(audioEl, audioPitchSemitones);

      if (opts.updateUrl) {
        syncUrlWithKeySelection(keySelect, shift, targetKey);
      }

      if (opts.announce && typeof showToast === "function") {
        const signed = SongbookTransposer.shortestSignedSemitones(shift);
        const signLabel = signed === 0 ? "Original" : signed > 0 ? "+" + signed : String(signed);
        if (parsedBase) {
          showToast("Key: " + targetKey + " (" + signLabel + ")");
        } else {
          showToast(signed === 0 ? "Pitch: Original" : "Pitch: " + signLabel + " semitones");
        }
      }
    }

    // Check URL query parameters (?key=... or ?transpose=...) or {audiokey:...} initial pitch shift
    let initialDelta = 0;
    try {
      const params = new URLSearchParams(window.location.search);
      const urlKey = params.get("key");
      const urlTranspose = params.get("transpose");
      if (urlKey && parsedBase) {
        const parsedUrlKey = SongbookTransposer.parseKey(urlKey);
        if (parsedUrlKey) {
          initialDelta = SongbookTransposer.normalizeSemitones(
            parsedUrlKey.pitchClass - parsedBase.pitchClass
          );
        }
      } else if (urlTranspose !== null && urlTranspose !== "" && !isNaN(Number(urlTranspose))) {
        initialDelta = SongbookTransposer.normalizeSemitones(Math.round(Number(urlTranspose)));
      }
    } catch (_) {}

    // Apply initial key/audio pitch state (essential when URL specifies ?key= or .pro has {audiokey:...})
    const initialAudioPitch = SongbookTransposer.resolveAudioPitchSemitones(
      baseKey,
      audioKey,
      initialDelta
    );
    if (initialDelta !== 0 || initialAudioPitch !== 0) {
      applyTransposition(initialDelta, { updateUrl: false, announce: false });
    }

    keySelect.addEventListener("change", function () {
      const selectedDelta = parseInt(this.value, 10) || 0;
      applyTransposition(selectedDelta, { updateUrl: true, announce: true });
      this.blur();
    });
  });
})();

// --- Recently Played Songs (localStorage) ---
const RECENT_SONGS_KEY = "songbook_recent_songs";
const MAX_RECENT_SONGS = 9;

function getRecentSongs() {
  try {
    const raw = localStorage.getItem(RECENT_SONGS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function saveRecentSongs(list) {
  try {
    localStorage.setItem(RECENT_SONGS_KEY, JSON.stringify(list));
  } catch (_) {}
}

function recordRecentSong() {
  const titleEl = document.querySelector("#heading h2 a") || document.querySelector("#heading h2");
  const title = titleEl ? titleEl.textContent.trim() : document.title.trim();
  if (!title) return;

  const artistEl = document.querySelector('#heading a[href*="displayartist.php"]');
  const artist = artistEl ? artistEl.textContent.trim() : "";

  const keyEl = document.getElementById("key-select");
  const key = keyEl
    ? (keyEl.selectedOptions && keyEl.selectedOptions[0]
        ? keyEl.selectedOptions[0].textContent.trim()
        : keyEl.getAttribute("data-base-key") || "")
    : "";

  const params = new URLSearchParams(window.location.search);
  const chordpro = params.get("chordpro") || "";
  const id = chordpro || (window.location.pathname + window.location.search);
  const url = window.location.pathname + window.location.search;

  const recent = getRecentSongs().filter(item => (item.id || item.url) !== id);
  recent.unshift({
    id,
    title,
    artist,
    key,
    url,
    playedAt: Date.now()
  });

  if (recent.length > MAX_RECENT_SONGS) {
    recent.length = MAX_RECENT_SONGS;
  }
  saveRecentSongs(recent);
}

function formatRecentTime(timestamp) {
  if (!timestamp) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return "Played just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Played ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Played ${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return "Played yesterday";
  if (diffDays < 7) return `Played ${diffDays}d ago`;
  return "Played " + new Date(timestamp).toLocaleDateString();
}

function renderRecentSongs() {
  const container = document.getElementById("recent-songs-list");
  if (!container) return;

  const clearBtn = document.getElementById("clear-recent-songs");
  const songs = getRecentSongs();
  container.innerHTML = "";

  if (songs.length === 0) {
    if (clearBtn) clearBtn.style.display = "none";
    const empty = document.createElement("p");
    empty.className = "recent-songs-empty";
    empty.textContent = "No recently played songs yet. Play a song to see it here.";
    container.appendChild(empty);
    return;
  }

  if (clearBtn) clearBtn.style.display = "inline-flex";

  songs.forEach(item => {
    const card = document.createElement("div");
    card.className = "song-card";

    const titleDiv = document.createElement("div");
    titleDiv.className = "song-card-title";
    const titleLink = document.createElement("a");
    titleLink.href = item.url;
    titleLink.textContent = item.title;
    titleDiv.appendChild(titleLink);
    card.appendChild(titleDiv);

    const metaDiv = document.createElement("div");
    metaDiv.className = "song-card-meta";
    if (item.artist) {
      metaDiv.appendChild(document.createTextNode("by "));
      const artistLink = document.createElement("a");
      artistLink.href = "displayartist.php?artist=" + encodeURIComponent(item.artist);
      artistLink.textContent = item.artist;
      metaDiv.appendChild(artistLink);
    }
    if (item.key) {
      metaDiv.appendChild(document.createTextNode((item.artist ? " | " : "") + "Key: " + item.key));
    }
    if (metaDiv.childNodes.length > 0) {
      card.appendChild(metaDiv);
    }

    const timeText = formatRecentTime(item.playedAt);
    if (timeText) {
      const timeDiv = document.createElement("div");
      timeDiv.className = "song-card-lyrics";
      timeDiv.textContent = timeText;
      card.appendChild(timeDiv);
    }

    container.appendChild(card);
  });
}

document.addEventListener("DOMContentLoaded", function () {
  const container = document.getElementById("recent-songs-list");
  if (!container) return;

  renderRecentSongs();

  const clearBtn = document.getElementById("clear-recent-songs");
  if (clearBtn) {
    clearBtn.addEventListener("click", function () {
      try {
        localStorage.removeItem(RECENT_SONGS_KEY);
      } catch (_) {}
      renderRecentSongs();
    });
  }
});


