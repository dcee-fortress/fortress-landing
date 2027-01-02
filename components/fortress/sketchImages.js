import { SKETCH_TILES } from '@/lib/vision/sketchTakeoff'

const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('This sketch image could not be opened.'))
    image.src = src
  })

function draw(image, [x, y, w, h], edge, quality = 0.85, maxScale = 3) {
  const sw = image.width * w
  const sh = image.height * h
  const scale = Math.min(maxScale, edge / Math.max(sw, sh))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(sw * scale))
  canvas.height = Math.max(1, Math.round(sh * scale))
  const context = canvas.getContext('2d', { alpha: false })
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, image.width * x, image.height * y, sw, sh, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', quality)
}

/** The full sketch plus enlarged overlapping crops. */
export async function sketchViewsFromImage(src) {
  const image = await loadImage(src)
  return {
    // Enlarging the whole photo only blurs it. The crops carry the enlargement.
    full: draw(image, [0, 0, 1, 1], 1600, 0.92, 1),
    tiles: SKETCH_TILES.map((tile) => ({ id: tile.id, dataUrl: draw(image, tile.rect, 1200) })),
  }
}

/** A padded close-up of one proof reference. */
export async function sketchCropImage(src, crop) {
  const image = await loadImage(src)
  const tile = SKETCH_TILES.find((t) => t.id === crop?.id)
  let rect = tile?.rect || [0, 0, 1, 1]
  if (crop?.box) {
    const [x, y, w, h] = crop.box
    const width = Math.min(1, Math.max(0.3, w + 0.12))
    const height = Math.min(1, Math.max(0.2, h + 0.12))
    rect = [Math.min(1 - width, Math.max(0, x + w / 2 - width / 2)), Math.min(1 - height, Math.max(0, y + h / 2 - height / 2)), width, height]
  }
  return draw(image, rect, 800)
}
