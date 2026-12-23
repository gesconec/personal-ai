// Images stay in memory until the owner submits the form. Only browser-encoded
// pixels are sent, so the original filename and location metadata stay local.
async function encode(file) {
  if (!file || !["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw Error("Выберите изображение PNG, JPEG или WebP.");
  if (file.size > 15 * 1024 * 1024)
    throw Error("Размер файла превышает 15 МБ.");
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw Error("Не удалось прочитать изображение. Выберите другой файл.");
    }
    if (
      !img.naturalWidth ||
      !img.naturalHeight ||
      img.naturalWidth * img.naturalHeight > 50000000
    )
      throw Error(
        "Слишком большое изображение. Обрежьте его до области карты.",
      );
    const canvas = document.createElement("canvas");
    for (const side of [2400, 1920, 1600, 1280, 960]) {
      const scale = Math.min(
        1,
        side / Math.max(img.naturalWidth, img.naturalHeight),
      );
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext("2d", { alpha: false });
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      if (file.type !== "image/jpeg" && side === 2400) {
        const lossless = canvas.toDataURL("image/png");
        if (
          lossless.length <= 1400000 &&
          lossless.startsWith("data:image/png;")
        )
          return lossless;
      }
      const compressed = canvas.toDataURL("image/jpeg", 0.93);
      if (
        compressed.length <= 1400000 &&
        compressed.startsWith("data:image/jpeg;")
      )
        return compressed;
    }
    throw Error(
      "Не удалось уменьшить фото. Обрежьте его и попробуйте ещё раз.",
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
export function photoControl(icons) {
  return `<div class="photo-control">
 <label class="import-photo">${icons("image-plus")}<span>Фото, скриншот или QR-код</span>
 <small>PNG, JPEG, WebP до 15 МБ · можно вставить из буфера</small>
 <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Выбрать изображение карты"></label>
 <div class="preview" hidden><img alt="Предпросмотр карты"><button type="button" class="danger">Убрать изображение</button></div>
 <small role="status"></small></div>`;
}
export function bindPhoto(form, initial, api) {
  const root = form.querySelector(".photo-control"),
    picker = root.querySelector("input"),
    area = root.querySelector(".preview"),
    photo = area.querySelector("img"),
    status = root.querySelector('[role="status"]');
  let serial = 0;
  async function read(promise, changed) {
    const count = ++serial;
    status.textContent = "Подготавливаю изображение…";
    form.photoLoading = true;
    try {
      const data = await promise;
      if (count !== serial) return;
      photo.src = data;
      area.hidden = false;
      if (changed) form.photo = data;
      status.textContent = "";
    } catch (e) {
      if (count === serial)
        status.textContent = e.message || "Ошибка загрузки.";
    } finally {
      if (count === serial) form.photoLoading = false;
    }
  }
  if (initial)
    read(
      api("photo", { id: initial }).then((r) => r.image),
      false,
    );
  function choose(file) {
    if (!file) return;
    form.closest("dialog").dataset.dirty = "true";
    read(encode(file), true);
  }
  picker.onchange = () => {
    choose(picker.files[0]);
    picker.value = "";
  };
  form.onpaste = (e) => {
    if (e.clipboardData.files.length) {
      e.preventDefault();
      choose(e.clipboardData.files[0]);
    }
  };
  root.ondragover = (e) => e.preventDefault();
  root.ondrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    choose(e.dataTransfer.files[0]);
  };
  area.querySelector("button").onclick = () => {
    ++serial;
    form.photoLoading = false;
    form.photo = null;
    area.hidden = true;
    photo.removeAttribute("src");
    form.closest("dialog").dataset.dirty = "true";
    status.textContent = initial ? "После сохранения фото будет удалено." : "";
  };
}
export async function displayPhoto(modal, id, api) {
  const host = modal.querySelector(".pass-photo");
  if (!host) return;
  try {
    const { image } = await api("photo", { id });
    if (!host.isConnected || !modal.open) return;
    const img = new Image();
    img.alt = "Карта лояльности";
    img.src = image;
    await img.decode();
    if (!host.isConnected || !modal.open) return;
    host.replaceChildren(img);
    host.disabled = false;
    host.onclick = () => {
      const layer = document.createElement("dialog");
      layer.className = "lightbox";
      layer.innerHTML =
        '<button type="button" aria-label="Закрыть изображение">Готово</button><div class="magnify"></div><small>Коснитесь изображения, чтобы изменить масштаб</small>';
      const pan = layer.querySelector("div");
      const copy = img.cloneNode();
      pan.append(copy);
      document.body.append(layer);
      layer.querySelector("button").onclick = () => layer.close();
      layer.onclose = () => layer.remove();
      copy.onclick = (e) => {
        const x = e.offsetX / copy.clientWidth,
          y = e.offsetY / copy.clientHeight;
        if (pan.classList.toggle("zoom")) {
          pan.scrollLeft = copy.clientWidth * x - pan.clientWidth / 2;
          pan.scrollTop = copy.clientHeight * y - pan.clientHeight / 2;
        }
      };
      layer.showModal();
    };
  } catch {
    host.textContent =
      "Не удалось открыть изображение. Откройте карту повторно.";
  }
}
