document.documentElement.classList.add('js');
const observer = new IntersectionObserver(entries => {
  for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.add('visible'); observer.unobserve(entry.target); }
}, { threshold: 0.08 });
document.querySelectorAll('.reveal').forEach(element => observer.observe(element));

const frame = document.querySelector('.showcase-frame');
let screenshot = frame.querySelector('img');
const caption = document.querySelector('#showcase-caption');
const buttons = document.querySelectorAll('[data-shot]');
const images = new Map([[screenshot.getAttribute('src'), screenshot]]);
let selected = document.querySelector('[data-shot][aria-pressed="true"]');
for (const button of buttons) {
  button.addEventListener('click', async () => {
    if (selected === button) return;
    selected.setAttribute('aria-pressed', 'false');
    selected = button;
    selected.setAttribute('aria-pressed', 'true');
    const { shot, description } = button.dataset;
    if (!images.has(shot)) {
      const image = new Image(1440, 900);
      image.alt = description;
      image.setAttribute('aria-hidden', 'true');
      image.src = shot;
      images.set(shot, image);
      frame.append(image);
    }
    const next = images.get(shot);
    try {
      await next.decode();
    } catch {
      if (selected === button) {
        selected.setAttribute('aria-pressed', 'false');
        selected = Array.from(buttons).find(item => images.get(item.dataset.shot) === screenshot);
        selected.setAttribute('aria-pressed', 'true');
      }
      return;
    }
    if (selected !== button || next === screenshot) return;
    screenshot.removeAttribute('id');
    screenshot.setAttribute('aria-hidden', 'true');
    next.id = 'showcase-image';
    next.removeAttribute('aria-hidden');
    caption.textContent = description;
    screenshot = next;
  });
}

const backToTop = document.querySelector('.back-to-top');
function updateBackToTop() {
  backToTop.classList.toggle('visible', window.scrollY >= window.innerHeight);
}
window.addEventListener('scroll', updateBackToTop, { passive: true });
window.addEventListener('resize', updateBackToTop);
window.addEventListener('pageshow', updateBackToTop);
updateBackToTop();
