"use strict";

const STORAGE_KEY = "oxford-match-quest.deck.v1";
const PAIR_COUNT = 6;
const FRUIT_DECKS = [
  ["apple", "banana", "orange", "grapes", "pear", "strawberry"],
  ["peach", "plum", "kiwi", "pineapple", "mango", "watermelon"],
  ["cherry", "lemon", "lime", "raspberry", "blueberry", "blackberry"],
].map((words, round) => ({
  title: "Fruit",
  pairs: words.map((word, index) => ({ word, image: round * PAIR_COUNT + index })),
}));
const RECORDED_WORDS = new Set(FRUIT_DECKS.flatMap(({ pairs }) => pairs.map(({ word }) => word)));
const SHOP_ORDERS = [
  [[["apple", 2], ["banana", 3]], [["orange", 1], ["pear", 2]],
    [["grapes", 2], ["strawberry", 3]], [["apple", 3], ["orange", 2]]],
  [[["peach", 3], ["plum", 2]], [["kiwi", 1], ["mango", 3]],
    [["pineapple", 1], ["watermelon", 2]], [["plum", 3], ["mango", 2]]],
  [[["cherry", 3], ["lemon", 1]], [["lime", 2], ["blueberry", 3]],
    [["raspberry", 2], ["blackberry", 3]], [["cherry", 2], ["blackberry", 1]]],
];
// Allow one extra item beyond the largest requested quantity.
const SHOP_MAX_QUANTITY = Math.max(...SHOP_ORDERS.flat(2).map(([, quantity]) => quantity)) + 1;
const SHOP_NOUNS = {
  grapes: ["bunch of grapes", "bunches of grapes"],
  watermelon: ["slice of watermelon", "slices of watermelon"],
  cherry: ["cherry", "cherries"],
  blueberry: ["blueberry", "blueberries"],
  raspberry: ["raspberry", "raspberries"],
  blackberry: ["blackberry", "blackberries"],
  strawberry: ["strawberry", "strawberries"],
  peach: ["peach", "peaches"],
  mango: ["mango", "mangoes"],
};
const SHOP_NUMBERS = ["", "one", "two", "three"];

function shopRequest(order) {
  const items = order.map(([word, quantity]) => {
    const forms = SHOP_NOUNS[word] || [word, `${word}s`];
    return `${SHOP_NUMBERS[quantity]} ${forms[quantity === 1 ? 0 : 1]}`;
  });
  return `Can I have ${items.join(" and ")}, please?`;
}

function shopRecordingName(order) {
  return order.flat().join("-") + ".wav";
}

const MODE_HELP = {
  match: "Выбери слово и найди к нему картинку.",
  listen: "Послушай слово и выбери картинку.",
  shop: "Послушай заказ и собери фрукты.",
};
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
const LocalRecognition = [window.SpeechRecognition, window.webkitSpeechRecognition].find((Recognition) =>
  Recognition && "processLocally" in Recognition.prototype &&
  typeof Recognition.available === "function" && typeof Recognition.install === "function");
let shopLanguage;
let soundEnabled = true;
let activeAudio;
let activeSpeech;
let customDeck = readDeck();
let activeRound = customDeck ? -1 : 0;
let deck = customDeck || FRUIT_DECKS[0];
let mode = "match";
let draftImages = [];
let editorSession = 0;
let loadingImages = 0;
let selections;
let found;
let listening;
let shop;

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
    const builtIn = Number.isInteger(image) && image >= 0 && image < PAIR_COUNT * FRUIT_DECKS.length;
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
    return saved ? validateDeck(JSON.parse(saved)) : null;
  } catch {
    return null;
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
    const round = Math.floor(image / PAIR_COUNT) + 1;
    const cell = image % PAIR_COUNT;
    art.className = `art sprite sprite-${round}`;
    art.style.backgroundPosition = `${cell % 3 * 50}% ${Math.floor(cell / 3) * 100}%`;
    art.setAttribute("aria-hidden", "true");
    return art;
  }
  const art = new Image();
  art.className = "art";
  art.src = image;
  art.alt = "";
  return art;
}

function drawRounds() {
  const choices = FRUIT_DECKS.map((_, index) => [index, `Раунд ${index + 1}`]);
  if (customDeck && mode !== "shop") choices.push([-1, "Мой набор"]);
  byId("rounds").replaceChildren(...choices.map(([index, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button secondary";
    button.textContent = label;
    button.setAttribute("aria-pressed", String(index === activeRound));
    button.addEventListener("click", () => {
      if (index !== activeRound) {
        openRound(index);
        byId("rounds").querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      }
    });
    return button;
  }));
}

function openRound(index, message) {
  activeRound = index;
  deck = FRUIT_DECKS[index] || customDeck;
  showActivity(mode, message);
}

function showActivity(next, message) {
  stopPronunciation();
  if (mode === "shop" && next !== "shop") clearShopVoice();
  mode = next;
  if (mode === "shop" && activeRound < 0) {
    activeRound = 0;
    deck = FRUIT_DECKS[activeRound];
  }
  drawRounds();
  document.querySelectorAll("[data-mode]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  });
  Object.keys(MODE_HELP).forEach((name) => {
    byId(`${name}-activity`).hidden = name !== mode;
  });
  byId("instructions").textContent = MODE_HELP[mode];
  byId("match-progress").hidden = mode !== "match";
  byId("topic").textContent = activeRound >= 0 ? `Fruit · Раунд ${activeRound + 1} из ${FRUIT_DECKS.length}` : deck.title;
  if (mode === "match") startRound(message);
  if (mode === "listen") startListening();
  if (mode === "shop") newOrder();
}

function startRound(message = "Выбери слово или картинку.") {
  stopPronunciation();
  soundMessage.textContent = "";
  selections = { word: null, picture: null };
  found = 0;
  byId("next-round").hidden = true;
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

function makePictureCard(id, position, activityDeck = deck) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "card picture";
  button.dataset.pair = String(id);
  button.append(makeArt(activityDeck.pairs[id].image));
  button.setAttribute("aria-label", `Картинка ${position + 1}`);
  return button;
}

function drawCards(container, side, order) {
  container.replaceChildren(...order.map((id, position) => {
    const button = side === "picture" ? makePictureCard(id, position) : document.createElement("button");
    if (side === "word") {
      button.type = "button";
      button.className = "card word";
      button.dataset.pair = String(id);
      button.textContent = deck.pairs[id].word;
      button.lang = "en-GB";
    }
    button.setAttribute("aria-pressed", "false");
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

function playRecording(path, status) {
  stopPronunciation();
  const audio = new Audio(path);
  activeAudio = audio;
  return audio.play().then(() => activeAudio === audio).catch(() => {
    if (activeAudio === audio) status.textContent = "Не удалось воспроизвести запись. Попробуй ещё раз.";
    return false;
  });
}

function pronounce(word, status = soundMessage, manual = false) {
  if (!manual && !soundEnabled) return false;
  status.textContent = "";

  const key = word.toLowerCase();
  if (RECORDED_WORDS.has(key)) {
    return playRecording(`audio/fable/${key}.wav`, status);
  }

  stopPronunciation();
  const voice = speech?.getVoices().find((item) =>
    item.localService && item.lang.replace("_", "-").toLowerCase() === "en-gb" &&
    /^(Daniel|Arthur|Eddy|Reed|Grandpa)\b/i.test(item.name));
  if (!voice) {
    status.textContent = "Для нового слова нужен британский мужской голос, доступный в браузере.";
    return false;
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
    status.textContent = "Браузер не смог озвучить это слово.";
  };
  activeSpeech = utterance;
  speech.speak(utterance);
  return true;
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
  const nextAvailable = complete && activeRound >= 0 && activeRound < FRUIT_DECKS.length - 1;
  byId("next-round").hidden = !nextAvailable;
  (words.querySelector(".card:enabled") || byId(nextAvailable ? "next-round" : "restart")).focus({ preventScroll: true });
}

function startListening() {
  listening = { order: shuffle(deck.pairs.map((_, index) => index)), position: 0 };
  drawListeningQuestion();
}

function drawListeningQuestion() {
  stopPronunciation();
  const { position, order } = listening;
  byId("listen-restart").hidden = true;
  byId("listen-next").hidden = true;
  byId("listen-play").disabled = false;
  byId("listen-count").textContent = `Слово ${position + 1} из ${PAIR_COUNT}`;
  byId("listen-feedback").textContent = "Нажми «Послушать».";
  const cards = shuffle(order).map((id, index) => {
    const button = makePictureCard(id, index);
    button.disabled = true;
    button.addEventListener("click", () => checkListeningAnswer(id, button));
    return button;
  });
  byId("listen-pictures").replaceChildren(...cards);
}

function checkListeningAnswer(id, button) {
  const { order, position } = listening;
  const status = byId("listen-feedback");
  if (id !== order[position]) {
    status.textContent = "Послушай ещё раз или попробуй другую картинку.";
    return;
  }
  button.classList.add("matched");
  byId("listen-pictures").querySelectorAll("button").forEach((card) => { card.disabled = true; });
  byId("listen-play").disabled = true;
  const complete = position + 1 === PAIR_COUNT;
  status.textContent = complete ? "Все шесть слов угаданы на слух!" : "Верно! Готов к следующему слову?";
  const next = byId(complete ? "listen-restart" : "listen-next");
  next.hidden = false;
  next.focus({ preventScroll: true });
}

byId("listen-play").addEventListener("click", async () => {
  const attempt = listening;
  const { order, position } = attempt;
  const status = byId("listen-feedback");
  const player = byId("listen-play");
  player.disabled = true;
  const cards = byId("listen-pictures").querySelectorAll("button");
  cards.forEach((button) => { button.disabled = true; });
  const ready = await pronounce(deck.pairs[order[position]].word, status, true);
  if (mode !== "listen" || listening !== attempt || listening.position !== position) return;
  player.disabled = false;
  if (ready) {
    status.textContent = "Какой фрукт ты услышал?";
    cards.forEach((button) => { button.disabled = false; });
  }
});
byId("listen-next").addEventListener("click", () => {
  listening.position++;
  drawListeningQuestion();
  byId("listen-play").focus({ preventScroll: true });
});
byId("listen-restart").addEventListener("click", () => {
  startListening();
  byId("listen-play").focus({ preventScroll: true });
});

function newOrder() {
  stopPronunciation();
  clearShopVoice();
  const orders = SHOP_ORDERS[activeRound];
  const choices = orders.filter((order) => order !== shop?.order);
  const order = shop?.round === activeRound ? shuffle(choices)[0] : orders[0];
  shop = { round: activeRound, order, picked: new Map(), heard: false, complete: false, answered: false };
  byId("shop-listen").disabled = false;
  byId("shop-listen").textContent = "♫ Послушать заказ";
  byId("shop-check").hidden = false;
  byId("shop-dialogue").hidden = true;
  byId("shop-record").hidden = false;
  byId("shop-recognition-settings").hidden = true;
  byId("shop-recognition-settings").open = false;
  byId("shop-skip-recording").hidden = true;
  setShopCaptureControls(false);
  byId("shop-voice-status").textContent = "";
  byId("shop-pictures").replaceChildren(...shuffle(deck.pairs.map((_, index) => index)).map((id, position) => {
    const word = deck.pairs[id].word;
    const card = makePictureCard(id, position);
    card.dataset.word = word;
    const count = document.createElement("span");
    count.className = "shop-card-count";
    count.setAttribute("aria-hidden", "true");
    card.append(count);
    card.addEventListener("click", () => changeShopQuantity(word, 1));
    return card;
  }));
  byId("shop-model").replaceChildren(...[
    shopRequest(order),
    "Here you are!",
    "Thank you!",
    "You’re welcome!",
  ].map((line) => {
    const paragraph = document.createElement("p");
    paragraph.textContent = line;
    return paragraph;
  }));
  byId("shop-model").hidden = true;
  const reveal = byId("shop-reveal");
  reveal.hidden = true;
  reveal.setAttribute("aria-expanded", "false");
  reveal.textContent = "Показать фразу";
  renderBasket();
  setShopFeedback("Нажми «Послушать заказ».");
}

function renderBasket() {
  const basket = byId("shop-basket");
  basket.parentElement.classList.toggle("basket-complete", shop.complete);
  const total = [...shop.picked.values()].reduce((sum, quantity) => sum + quantity, 0);
  byId("shop-count").textContent = String(total);
  byId("shop-pictures").querySelectorAll("button").forEach((card) => {
    const word = card.dataset.word;
    const quantity = shop.picked.get(word) || 0;
    const badge = card.querySelector(".shop-card-count");
    badge.hidden = quantity === 0;
    badge.textContent = `×${quantity}`;
    card.disabled = !shop.heard || shop.complete;
    card.classList.toggle("in-basket", quantity > 0);
    card.setAttribute("aria-label", `Добавить ${word}. В корзине: ${quantity}`);
  });
  const items = Array.from(shop.picked, ([word, quantity]) => {
    const { image } = deck.pairs.find((pair) => pair.word === word);
    const item = document.createElement("div");
    item.className = "basket-item";
    const count = document.createElement("span");
    count.className = "basket-quantity";
    count.textContent = `×${quantity}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button secondary basket-remove";
    remove.dataset.remove = word;
    remove.disabled = shop.complete;
    remove.textContent = "−1";
    remove.setAttribute("aria-label", `Убрать один ${word}. В корзине: ${quantity}`);
    remove.addEventListener("click", () => {
      changeShopQuantity(word, -1);
      const target = shop.picked.has(word)
        ? basket.querySelector(`[data-remove="${word}"]`)
        : byId("shop-pictures").querySelector(`[data-word="${word}"]`);
      target?.focus({ preventScroll: true });
    });
    item.append(makeArt(image), count, remove);
    return item;
  });
  if (items.length === 0) {
    const empty = document.createElement("p");
    empty.className = "basket-empty";
    empty.textContent = "Пока пусто";
    items.push(empty);
  }
  basket.replaceChildren(...items);
  byId("shop-check").disabled = !shop.heard || shop.complete || total === 0;
  byId("shop-clear").disabled = shop.complete || total === 0;
}

function setShopFeedback(message, style = "") {
  const status = byId("shop-feedback");
  status.textContent = message;
  status.className = style;
}

function changeShopQuantity(word, change) {
  if (!shop.heard || shop.complete) return;
  const quantity = (shop.picked.get(word) || 0) + change;
  if (quantity > SHOP_MAX_QUANTITY) {
    setShopFeedback(`Можно взять до ${SHOP_MAX_QUANTITY} одинаковых фруктов. Кнопка «−1» убирает один.`, "retry");
    return;
  }
  if (quantity <= 0) {
    shop.picked.delete(word);
  } else {
    shop.picked.set(word, quantity);
  }
  renderBasket();
  setShopFeedback(shop.picked.size ? "Когда заказ собран, скажи «Here you are!» и нажми кнопку." : "Выбери фрукты на прилавке.");
}

function emptyShopBasket(message, style = "") {
  shop.picked.clear();
  renderBasket();
  setShopFeedback(message, style);
}

byId("shop-clear").addEventListener("click", () => {
  if (!shop.heard || shop.complete || shop.picked.size === 0) return;
  emptyShopBasket("Корзина очищена. Можно собрать заказ снова.");
  byId("shop-pictures").querySelector("button:enabled")?.focus({ preventScroll: true });
});

byId("shop-listen").addEventListener("click", async () => {
  const attempt = shop;
  const button = byId("shop-listen");
  const status = byId("shop-feedback");
  button.disabled = true;
  const ready = await playRecording(`audio/fable/orders/${shopRecordingName(attempt.order)}`, status);
  if (mode !== "shop" || shop !== attempt) return;
  button.disabled = false;
  if (!ready) return;
  if (!attempt.heard) {
    attempt.heard = true;
    renderBasket();
    setShopFeedback("Нажимай на фрукт, чтобы добавить по одному. Кнопка «−1» в корзине убирает один.");
  }
  button.textContent = "♫ Послушать ещё раз";
});
byId("shop-check").addEventListener("click", () => {
  if (!shop.heard || shop.complete || shop.picked.size === 0) return;
  const rightKinds = shop.picked.size === shop.order.length &&
    shop.order.every(([word]) => shop.picked.has(word));
  if (!rightKinds) {
    emptyShopBasket("Проверь виды фруктов. Корзина очищена. Переслушай заказ и собери его заново.", "retry");
    byId("shop-listen").focus({ preventScroll: true });
    return;
  }
  if (!shop.order.every(([word, quantity]) => shop.picked.get(word) === quantity)) {
    emptyShopBasket("Проверь количество. Корзина очищена. Переслушай заказ и собери его заново.", "retry");
    byId("shop-listen").focus({ preventScroll: true });
    return;
  }
  shop.complete = true;
  stopPronunciation();
  renderBasket();
  byId("shop-listen").disabled = true;
  byId("shop-check").hidden = true;
  byId("shop-reveal").hidden = false;
  byId("shop-dialogue").hidden = false;
  const attempt = shop;
  const status = byId("shop-voice-status");
  status.textContent = "";
  setShopFeedback("Заказ собран! Дождись ответа покупателя.", "success");
  setShopCaptureControls(true);
  const playback = playRecording("audio/fable/thank-you.wav", status);
  const buyer = activeAudio;
  const allowReply = () => {
    if (mode !== "shop" || shop !== attempt) return;
    setShopCaptureControls(false);
    setShopFeedback("Твоя очередь. Ответь покупателю «You’re welcome!».", "success");
    byId("shop-record").focus({ preventScroll: true });
  };
  buyer.addEventListener("ended", allowReply, { once: true });
  buyer.addEventListener("error", allowReply, { once: true });
  playback.then((playing) => {
    if (!playing) allowReply();
  });
  prepareShopRecognition(attempt);
});

function setShopCaptureControls(busy) {
  for (const id of ["shop-record", "shop-enable-recognition", "shop-skip-recording"]) {
    byId(id).disabled = busy;
  }
}

async function prepareShopRecognition(attempt) {
  if (!LocalRecognition) return;
  const choices = shopLanguage ? [shopLanguage] : await Promise.all(["en-GB", "en-US"].map(async (lang) => {
    const options = { langs: [lang], processLocally: true };
    try {
      return { options, state: await LocalRecognition.available(options) };
    } catch {
      return { options, state: "unavailable" };
    }
  }));
  if (mode !== "shop" || shop !== attempt || attempt.answered) return;
  const ready = choices.find(({ state }) => state === "available");
  const setup = choices.find(({ state }) => state === "downloadable" || state === "downloading");
  if (ready) {
    shopLanguage = ready;
    attempt.recognitionOptions = ready.options;
  }
  attempt.recognitionSetup = ready ? null : setup?.options;
  byId("shop-recognition-settings").hidden = !attempt.recognitionSetup;
}

byId("shop-enable-recognition").addEventListener("click", async () => {
  const attempt = shop;
  if (!attempt?.recognitionSetup || attempt.capture || attempt.voiceRequest || attempt.answered) return;
  setShopCaptureControls(true);
  const status = byId("shop-voice-status");
  status.textContent = "Загружаю английский для распознавания на этом устройстве…";
  let installed = false;
  try {
    installed = await LocalRecognition.install(attempt.recognitionSetup);
  } catch {
    // The local package can be unavailable in the embedded browser.
  }
  if (mode !== "shop" || shop !== attempt) return;
  if (installed) {
    shopLanguage = { options: attempt.recognitionSetup, state: "available" };
    await prepareShopRecognition(attempt);
  }
  if (mode !== "shop" || shop !== attempt) return;
  setShopCaptureControls(false);
  status.textContent = installed
    ? "Распознавание готово. Нажми «Ответь “You’re welcome!”»."
    : "Английский загрузить не удалось. Игра ответит после паузы.";
});

function closeShopVoiceContext(context) {
  if (context && context.state !== "closed") context.close().catch(() => {});
}

function stopShopCapture(capture) {
  if (capture.stopped) return;
  capture.stopped = true;
  clearTimeout(capture.timer);
  clearInterval(capture.pauseTimer);
  capture.recognition?.abort();
  if (capture.recorder.state !== "inactive") capture.recorder.stop();
  capture.stream.getTracks().forEach((track) => track.stop());
  closeShopVoiceContext(capture.context);
}

function cancelShopCapture() {
  if (!shop) return;
  closeShopVoiceContext(shop.voiceRequest?.context);
  shop.voiceRequest = null;
  const capture = shop.capture;
  shop.capture = null;
  if (capture) stopShopCapture(capture);
}

function clearShopVoice() {
  cancelShopCapture();
  if (!shop?.voiceUrl) return;
  const player = byId("shop-voice-player");
  player.pause();
  player.removeAttribute("src");
  player.load();
  player.hidden = true;
  URL.revokeObjectURL(shop.voiceUrl);
  shop.voiceUrl = null;
}

function finishShopDialogue() {
  shop.answered = true;
  byId("shop-record").hidden = true;
  byId("shop-recognition-settings").hidden = true;
  byId("shop-skip-recording").hidden = true;
  setShopFeedback("Диалог завершён!", "success");
  byId("shop-voice-status").textContent = shop.voiceUrl ? "Можешь прослушать свою реплику." : "";
  (shop.voiceUrl ? byId("shop-voice-player") : byId("shop-next")).focus({ preventScroll: true });
}

function finishShopRecording(attempt, capture) {
  stopShopCapture(capture);
  if (mode !== "shop" || shop !== attempt || shop.capture !== capture) return;
  shop.capture = null;
  setShopCaptureControls(false);
  if (capture.parts.length) {
    const clip = new Blob(capture.parts, { type: capture.recorder.mimeType || capture.parts[0].type });
    shop.voiceUrl = URL.createObjectURL(clip);
    const player = byId("shop-voice-player");
    player.src = shop.voiceUrl;
    player.hidden = false;
  }
  if (capture.shouldReply) {
    finishShopDialogue();
  } else {
    byId("shop-voice-status").textContent = capture.message || "Не расслышал «You’re welcome!». Попробуй ещё раз.";
  }
}

function watchShopPause(capture) {
  const { context, stream } = capture;
  let analyser;
  try {
    analyser = context?.createAnalyser();
    if (analyser) {
      analyser.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(analyser);
    }
  } catch {
    analyser = null;
  }
  if (!analyser) {
    capture.message = "Браузер не смог услышать паузу. Можно продолжить без микрофона.";
    byId("shop-skip-recording").hidden = false;
    return;
  }
  const samples = new Float32Array(analyser.fftSize);
  let noise = 0.004;
  let voicedFrames = 0;
  let lastVoice = 0;
  capture.pauseTimer = setInterval(() => {
    if (context.state !== "running") return;
    analyser.getFloatTimeDomainData(samples);
    const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
    const now = performance.now();
    if (rms > Math.max(0.012, noise * 2.8)) {
      voicedFrames++;
      lastVoice = now;
      return;
    }
    noise = noise * 0.95 + rms * 0.05;
    if (voicedFrames >= 3 && now - lastVoice >= 480) {
      capture.shouldReply = true;
      stopShopCapture(capture);
    } else if (now - lastVoice >= 220 && voicedFrames < 3) {
      voicedFrames = 0;
    }
  }, 40);
}

function startShopRecognition(attempt, capture) {
  if (!attempt.recognitionOptions) {
    watchShopPause(capture);
    return;
  }
  const recognizer = new LocalRecognition();
  recognizer.processLocally = true;
  recognizer.lang = attempt.recognitionOptions.langs[0];
  recognizer.continuous = true;
  recognizer.interimResults = true;
  recognizer.addEventListener("start", () => {
    if (shop === attempt && attempt.capture === capture && !capture.stopped) {
      byId("shop-voice-status").textContent = "Слушаю. Скажи «You’re welcome!».";
    }
  }, { once: true });
  recognizer.addEventListener("result", (event) => {
    if (shop !== attempt || attempt.capture !== capture || capture.stopped) return;
    const text = Array.from(event.results, (result) => result[0]?.transcript || "")
      .join(" ").replace(/['’]/g, "").replace(/[^a-z]+/gi, " ");
    if (/\b(?:youre|you are|your) welcome\b/i.test(text)) {
      capture.shouldReply = true;
      stopShopCapture(capture);
    }
  });
  recognizer.addEventListener("end", () => stopShopCapture(capture), { once: true });
  recognizer.addEventListener("error", ({ error }) => {
    if (capture.stopped) return;
    if (error !== "no-speech") {
      capture.message = "Распознавание прервалось. Нажми «Ответь “You’re welcome!”» ещё раз.";
    }
    stopShopCapture(capture);
  }, { once: true });
  try {
    recognizer.start(capture.stream.getAudioTracks()[0]);
    capture.recognition = recognizer;
  } catch {
    watchShopPause(capture);
  }
}

byId("shop-record").addEventListener("click", async () => {
  const attempt = shop;
  if (mode !== "shop" || !attempt?.complete || attempt.answered || attempt.capture || attempt.voiceRequest) return;
  const status = byId("shop-voice-status");
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder !== "function") {
    status.textContent = "Микрофон недоступен. Можно продолжить без записи.";
    byId("shop-skip-recording").hidden = false;
    return;
  }
  clearShopVoice();
  byId("shop-skip-recording").hidden = true;
  const request = {};
  attempt.voiceRequest = request;
  setShopCaptureControls(true);
  stopPronunciation();
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (AudioContext) {
    try {
      request.context = new AudioContext();
      request.context.resume().catch(() => {});
    } catch {
      closeShopVoiceContext(request.context);
      request.context = null;
    }
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (mode !== "shop" || shop !== attempt || attempt.voiceRequest !== request) {
      stream.getTracks().forEach((track) => track.stop());
      closeShopVoiceContext(request.context);
      return;
    }
    const recorder = new MediaRecorder(stream);
    const capture = { stream, recorder, context: request.context, parts: [] };
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) capture.parts.push(event.data);
    });
    recorder.addEventListener("stop", () => finishShopRecording(attempt, capture), { once: true });
    recorder.addEventListener("error", () => {
      if (shop !== attempt || attempt.capture !== capture) return;
      cancelShopCapture();
      setShopCaptureControls(false);
      status.textContent = "Запись не получилась. Попробуй ещё раз или скажи без записи.";
    }, { once: true });
    recorder.start();
    attempt.voiceRequest = null;
    attempt.capture = capture;
    startShopRecognition(attempt, capture);
    capture.timer = setTimeout(() => stopShopCapture(capture), 8000);
    status.textContent = capture.recognition
      ? "Готовлю микрофон…"
      : "Слушаю. Скажи «You’re welcome!» и сделай короткую паузу.";
  } catch {
    stream?.getTracks().forEach((track) => track.stop());
    closeShopVoiceContext(request.context);
    if (mode !== "shop" || shop !== attempt || attempt.voiceRequest !== request) return;
    attempt.voiceRequest = null;
    setShopCaptureControls(false);
    byId("shop-skip-recording").hidden = false;
    status.textContent = "Микрофон недоступен. Разреши доступ или продолжи без записи.";
  }
});
byId("shop-skip-recording").addEventListener("click", () => {
  if (mode === "shop" && shop?.complete && !shop.answered && !shop.capture && !shop.voiceRequest) finishShopDialogue();
});
byId("shop-voice-player").addEventListener("play", stopPronunciation);
window.addEventListener("pagehide", clearShopVoice);

byId("shop-next").addEventListener("click", () => {
  newOrder();
  byId("shop-listen").focus({ preventScroll: true });
});
byId("shop-reveal").addEventListener("click", () => {
  const model = byId("shop-model");
  model.hidden = !model.hidden;
  byId("shop-reveal").setAttribute("aria-expanded", String(!model.hidden));
  byId("shop-reveal").textContent = model.hidden ? "Показать фразу" : "Скрыть фразу";
});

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
    customDeck = collectDraft();
  } catch (error) {
    editorMessage.textContent = error.message;
    return;
  }
  let message = "Набор сохранён. Начинай играть!";
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(customDeck));
  } catch {
    message = "Набор открыт на этот урок. Чтобы сохранить его на будущее, скачай набор в редакторе.";
  }
  editor.close();
  mode = "match";
  openRound(-1, message);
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
  if (mode === "shop" && (shop.capture || shop.voiceRequest)) {
    cancelShopCapture();
    setShopCaptureControls(false);
    byId("shop-voice-status").textContent = "Запись остановлена. Можно записать ответ снова.";
  }
  showDraft(deck);
  editorMessage.textContent = "";
  editor.showModal();
});
byId("close-editor").addEventListener("click", () => editor.close());
editor.addEventListener("close", () => editorSession++);
byId("restart").addEventListener("click", () => startRound());
byId("next-round").addEventListener("click", () => {
  openRound(activeRound + 1);
  byId("words").querySelector(".card")?.focus({ preventScroll: true });
});
document.querySelectorAll("[data-mode]").forEach((button) => {
  button.addEventListener("click", () => {
    if (mode !== button.dataset.mode) showActivity(button.dataset.mode);
  });
});
openRound(activeRound);
