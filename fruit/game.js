"use strict";

const STORAGE_KEY = "oxford-match-quest.deck.v1";
const PAIR_COUNT = 6;
const DEFAULT_DECK = {
  title: "Fruit",
  pairs: ["apple", "banana", "orange", "grapes", "pear", "strawberry"]
    .map((word, image) => ({ word, image })),
};
const RECORDED_WORDS = new Set(DEFAULT_DECK.pairs.map(({ word }) => word));
const byId = (id) => document.getElementById(id);
const words = byId("words");
const pictures = byId("pictures");
const feedback = byId("feedback");
const editor = byId("editor");
const form = byId("deck-form");
const titleField = byId("deck-title");
const pairFields = byId("editor-pairs");
const editorMessage = byId("editor-message");
const importField = byId("import");
const soundButton = byId("sound");
const soundMessage = byId("sound-message");
const speech = window.speechSynthesis;
let soundEnabled = true;
let activeAudio;
let activeSpeech;
let deck = readDeck();
let draftImages = [];
let editorSession = 0;
let loadingImages = 0;
let selections;
let found;

function validateDeck(value) {
  if (typeof value?.title !== "string" || !value.title.trim() ||
      value.title.length > 45 || !Array.isArray(value.pairs) ||
      value.pairs.length !== PAIR_COUNT) {
    throw new Error("Укажи название темы и заполни шесть пар.");
  }
  const seen = new Set();
  const pairs = value.pairs.map((pair, index) => {
    if (typeof pair?.word !== "string" || !pair.word.trim() || pair.word.length > 38) {
      throw new Error(`Проверь слово в паре № ${index + 1}.`);
    }
    const word = pair.word.trim();
    const key = word.toLowerCase();
    if (seen.has(key)) throw new Error(`Слово «${word}» повторяется. Введи разные слова.`);
    seen.add(key);
    const image = pair.image;
    const builtIn = Number.isInteger(image) && image >= 0 && image < PAIR_COUNT;
    const uploaded = typeof image === "string" && image.length < 1500000 &&
      /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image);
    if (!builtIn && !uploaded) throw new Error(`Проверь картинку в паре № ${index + 1}.`);
    return { word, image };
  });
  return { title: value.title.trim(), pairs };
}

function readDeck() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? validateDeck(JSON.parse(saved)) : DEFAULT_DECK;
  } catch {
    return DEFAULT_DECK;
  }
}

function shuffle(items) {
  const copy = items.slice();
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

function makeArt(image) {
  if (Number.isInteger(image)) {
    const art = document.createElement("span");
    art.className = "art sprite";
    art.style.backgroundPosition = `${image % 3 * 50}% ${Math.floor(image / 3) * 100}%`;
    art.setAttribute("aria-hidden", "true");
    return art;
  }
  const art = new Image();
  art.className = "art";
  art.src = image;
  art.alt = "";
  return art;
}

function startRound(message = "Выбери слово или картинку.") {
  stopPronunciation();
  soundMessage.textContent = "";
  selections = { word: null, picture: null };
  found = 0;
  byId("topic").textContent = deck.title;
  const ids = deck.pairs.map((_, index) => index);
  const wordOrder = shuffle(ids);
  const pictureOrder = shuffle(ids);
  if (wordOrder.every((id, index) => id === pictureOrder[index])) {
    pictureOrder.push(pictureOrder.shift());
  }
  drawCards(words, "word", wordOrder);
  drawCards(pictures, "picture", pictureOrder);
  updateProgress();
  setFeedback(message);
}

function drawCards(container, side, order) {
  container.replaceChildren(...order.map((id, position) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `card ${side}`;
    button.dataset.pair = String(id);
    button.setAttribute("aria-pressed", "false");
    if (side === "word") {
      button.textContent = deck.pairs[id].word;
      button.lang = "en-GB";
    } else {
      button.append(makeArt(deck.pairs[id].image));
      button.setAttribute("aria-label", `Картинка ${position + 1}`);
    }
    button.addEventListener("click", () => {
      if (side === "word") pronounce(deck.pairs[id].word);
      selectCard(side, button);
    });
    return button;
  }));
}

function stopPronunciation() {
  activeAudio?.pause();
  activeAudio = null;
  if (activeSpeech) {
    activeSpeech = null;
    speech.cancel();
  }
}

function pronounce(word) {
  if (!soundEnabled) return;
  stopPronunciation();
  soundMessage.textContent = "";

  const key = word.toLowerCase();
  if (RECORDED_WORDS.has(key)) {
    const audio = new Audio(`audio/fable/${key}.wav`);
    activeAudio = audio;
    audio.play().catch(() => {
      if (activeAudio === audio) soundMessage.textContent = "Не удалось воспроизвести запись слова.";
    });
    return;
  }

  const voice = speech?.getVoices().find((item) =>
    item.localService && item.lang.replace("_", "-").toLowerCase() === "en-gb" &&
    /^(Daniel|Arthur|Eddy|Reed|Grandpa)\b/i.test(item.name));
  if (!voice) {
    soundMessage.textContent = "Для нового слова нужен британский мужской голос, доступный в браузере.";
    return;
  }
  const utterance = new SpeechSynthesisUtterance(word);
  utterance.voice = voice;
  utterance.lang = "en-GB";
  utterance.rate = 0.9;
  utterance.onend = () => {
    if (activeSpeech === utterance) activeSpeech = null;
  };
  utterance.onerror = () => {
    if (activeSpeech !== utterance) return;
    activeSpeech = null;
    soundMessage.textContent = "Браузер не смог озвучить это слово.";
  };
  activeSpeech = utterance;
  speech.speak(utterance);
}

soundButton.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  soundButton.setAttribute("aria-pressed", String(soundEnabled));
  soundButton.textContent = soundEnabled ? "♫ Звук вкл." : "♫ Звук выкл.";
  stopPronunciation();
  soundMessage.textContent = "";
});
speech?.getVoices();

function selectCard(side, button) {
  const previous = selections[side];
  previous?.setAttribute("aria-pressed", "false");
  selections[side] = previous === button ? null : button;
  selections[side]?.setAttribute("aria-pressed", "true");
  const { word, picture } = selections;

  if (!word || !picture) {
    setFeedback(word ? "Теперь выбери картинку." : picture ? "Теперь выбери слово." : "Выбери слово или картинку.");
    return;
  }

  word.setAttribute("aria-pressed", "false");
  picture.setAttribute("aria-pressed", "false");
  selections = { word: null, picture: null };
  if (word.dataset.pair !== picture.dataset.pair) {
    setFeedback("Пока не пара. Попробуй ещё раз.", "retry");
    return;
  }

  found++;
  for (const card of [word, picture]) {
    card.disabled = true;
    card.classList.add("matched");
    const marker = document.createElement("span");
    marker.className = "pair-marker";
    marker.textContent = `✓ ${found}`;
    marker.setAttribute("aria-hidden", "true");
    card.append(marker);
  }
  updateProgress();
  const complete = found === PAIR_COUNT;
  setFeedback(complete ? "Все шесть пар найдены! Отличная работа!" : "Верно! Найди следующую пару.", "success");
  (words.querySelector(".card:enabled") || byId("restart")).focus({ preventScroll: true });
}

function setFeedback(message, style = "") {
  feedback.textContent = message;
  feedback.className = style;
}

function updateProgress() {
  byId("progress").value = found;
  byId("progress").textContent = `${found} из ${PAIR_COUNT}`;
  byId("progress-count").firstChild.textContent = `${found} `;
}

function showDraft(value) {
  editorSession++;
  loadingImages = 0;
  updateEditorButtons();
  titleField.value = value.title;
  draftImages = value.pairs.map((pair) => pair.image);
  pairFields.replaceChildren(...value.pairs.map(makeEditorRow));
}

function makeEditorRow(pair, index) {
  const row = document.createElement("div");
  row.className = "edit-pair";
  row.innerHTML = `
    <span class="pair-index" aria-hidden="true">${index + 1}</span>
    <span class="preview"></span>
    <label class="field">Слово <input aria-label="Слово ${index + 1}" required maxlength="38" autocomplete="off"></label>
    <button class="button secondary" type="button" aria-label="Заменить картинку ${index + 1}">Картинка…</button>
    <input type="file" accept="image/*" hidden>`;
  const preview = row.querySelector(".preview");
  const fileInput = row.querySelector('[type="file"]');
  const replace = row.querySelector("button");
  row.querySelector(".field input").value = pair.word;
  preview.append(makeArt(pair.image));
  replace.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    const session = editorSession;
    replace.disabled = true;
    loadingImages++;
    updateEditorButtons();
    editorMessage.textContent = "Готовлю картинку…";
    try {
      const source = await resizePicture(file);
      if (session !== editorSession) return;
      draftImages[index] = source;
      preview.replaceChildren(makeArt(source));
      editorMessage.textContent = "Картинка обновлена.";
    } catch (error) {
      if (session === editorSession) editorMessage.textContent = error.message;
    } finally {
      if (session === editorSession) {
        loadingImages--;
        replace.disabled = false;
        updateEditorButtons();
      }
    }
  });
  return row;
}

function updateEditorButtons() {
  for (const id of ["save", "download", "import-button"]) byId(id).disabled = loadingImages > 0;
}

async function resizePicture(file) {
  if (!file.type.startsWith("image/") || file.size > 20000000) {
    throw new Error("Выбери файл изображения размером до 20 МБ.");
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 480 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", .84);
  } catch {
    throw new Error("Не удалось открыть картинку. Попробуй файл JPG или PNG.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function collectDraft() {
  return validateDeck({
    title: titleField.value,
    pairs: Array.from(pairFields.querySelectorAll(".field input"),
      (field, index) => ({ word: field.value, image: draftImages[index] })),
  });
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (loadingImages) return;
  try {
    deck = collectDraft();
  } catch (error) {
    editorMessage.textContent = error.message;
    return;
  }
  let message = "Набор сохранён. Начинай играть!";
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(deck));
  } catch {
    message = "Набор открыт на этот урок. Чтобы сохранить его на будущее, скачай набор в редакторе.";
  }
  editor.close();
  startRound(message);
});

byId("download").addEventListener("click", () => {
  if (loadingImages) return;
  try {
    const data = collectDraft();
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "match-quest-deck.json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    editorMessage.textContent = "Копия набора скачана.";
  } catch (error) {
    editorMessage.textContent = error.message;
  }
});

byId("import-button").addEventListener("click", () => importField.click());
importField.addEventListener("change", async () => {
  const file = importField.files[0];
  importField.value = "";
  if (!file) return;
  const session = editorSession;
  loadingImages++;
  updateEditorButtons();
  try {
    if (file.size > 10000000) throw new Error("Набор слишком большой.");
    const imported = validateDeck(JSON.parse(await file.text()));
    if (session !== editorSession) return;
    showDraft(imported);
    editorMessage.textContent = "Набор открыт. Проверь пары и нажми «Сохранить и играть».";
  } catch {
    if (session === editorSession) editorMessage.textContent = "Не удалось открыть набор. Выбери файл, скачанный из Match Quest.";
  } finally {
    if (session === editorSession) {
      loadingImages--;
      updateEditorButtons();
    }
  }
});

byId("open-editor").addEventListener("click", () => {
  stopPronunciation();
  showDraft(deck);
  editorMessage.textContent = "";
  editor.showModal();
});
byId("close-editor").addEventListener("click", () => editor.close());
editor.addEventListener("close", () => editorSession++);
byId("restart").addEventListener("click", () => startRound());
startRound();
