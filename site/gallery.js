import PhotoSwipeLightbox from './vendor/photoswipe/photoswipe-lightbox.esm.min.js';

const zh = document.documentElement.lang.startsWith('zh');
const labels = zh ? {
  closeTitle: '关闭预览 (Esc)', zoomTitle: '放大或缩小', arrowPrevTitle: '上一张',
  arrowNextTitle: '下一张', errorMsg: '图片加载失败',
} : {
  closeTitle: 'Close preview (Esc)', zoomTitle: 'Zoom in or out', arrowPrevTitle: 'Previous image',
  arrowNextTitle: 'Next image', errorMsg: 'The image could not be loaded.',
};

const viewer = new PhotoSwipeLightbox({
  gallery: '[data-gallery]',
  children: 'a[data-preview]',
  pswpModule: () => import('./vendor/photoswipe/photoswipe.esm.min.js'),
  mainClass: 'art-viewer',
  bgOpacity: 0.96,
  showAnimationDuration: 320,
  hideAnimationDuration: 240,
  paddingFn: viewport => ({
    top: 56, bottom: 48, left: viewport.x > 760 ? 64 : 8, right: viewport.x > 760 ? 64 : 8,
  }),
  initialZoomLevel: ({ panAreaSize, elementSize }) =>
    Math.min(1.8, panAreaSize.x / elementSize.x, panAreaSize.y / elementSize.y),
  secondaryZoomLevel: level => Math.min(3, Math.max(1, level.initial * 2)),
  ...labels,
});

// Dimensions are available even for lazy images in inactive tabs and the guide's text links.
viewer.addFilter('domItemData', (data, link) => {
  const image = link.querySelector('img');
  const gallery = link.closest('[data-gallery]');
  data.width = Number(image?.getAttribute('width') || gallery.dataset.pageWidth);
  data.height = Number(image?.getAttribute('height') || gallery.dataset.pageHeight);
  data.alt ||= link.textContent.trim();
  return data;
});
viewer.addFilter('thumbBounds', bounds => bounds?.w ? bounds : undefined);

// Preserve the page width on systems that reserve space for a scrollbar.
viewer.on('beforeOpen', () => {
  const root = document.documentElement;
  root.style.setProperty('--viewer-scrollbar', (window.innerWidth - root.clientWidth) + 'px');
});
viewer.on('destroy', () => document.documentElement.style.removeProperty('--viewer-scrollbar'));

viewer.on('uiRegister', () => {
  viewer.pswp.element.setAttribute('aria-modal', 'true');
  viewer.pswp.element.setAttribute('aria-label', zh ? '图片预览' : 'Image preview');
  viewer.pswp.ui.registerElement({
    name: 'caption', order: 12, appendTo: 'root', isButton: false,
    onInit(element, pswp) {
      element.setAttribute('aria-live', 'polite');
      pswp.on('change', () => {
        const link = pswp.currSlide.data.element;
        const figure = link.closest('figure');
        const label = figure?.querySelector('figcaption strong, .guide-comparison figcaption')
          || link.closest('article.story')?.querySelector('h3');
        element.textContent = label?.textContent.trim() || pswp.currSlide.data.alt;
      });
    },
  });
});

viewer.init();
