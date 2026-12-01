for (const group of document.querySelectorAll('[data-tab-group]')) {
  const tablist = group.querySelector('[data-tabs]');
  const tabs = [...tablist.querySelectorAll('button')];
  const panels = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));
  const workbench = tablist.classList.contains('workbench-index');
  const wide = window.matchMedia('(min-width: 45.001rem)');

  function selectTab(index) {
    tabs.forEach((tab, position) => {
      const selected = position === index;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panels[position].hidden = !selected;
    });
  }

  tablist.setAttribute('role', 'tablist');
  if (workbench) {
    const setOrientation = () => tablist.setAttribute('aria-orientation', wide.matches ? 'vertical' : 'horizontal');
    setOrientation();
    wide.addEventListener('change', setOrientation);
  }
  tabs.forEach((tab, index) => {
    tab.setAttribute('role', 'tab');
    panels[index].setAttribute('role', 'tabpanel');
    panels[index].setAttribute('aria-labelledby', tab.id);
    tab.addEventListener('click', () => selectTab(index));
    tab.addEventListener('keydown', event => {
      const vertical = tablist.getAttribute('aria-orientation') === 'vertical';
      const destinations = {
        [vertical ? 'ArrowUp' : 'ArrowLeft']: (index + tabs.length - 1) % tabs.length,
        [vertical ? 'ArrowDown' : 'ArrowRight']: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      };
      const next = destinations[event.key];
      if (typeof next !== 'number') return;
      event.preventDefault();
      selectTab(next);
      tabs[next].focus();
    });
  });
  selectTab(0);
  tablist.hidden = false;
}

const join = document.querySelector('.story-join');
if (join && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      join.classList.add('joined');
      observer.disconnect();
    }
  });
  observer.observe(join);
}

if (navigator.clipboard) {
  for (const command of document.querySelectorAll('.command')) {
    const copy = command.querySelector('[data-copy]');
    const label = copy.textContent;
    const status = command.querySelector('[data-copy-status]');
    const code = command.querySelector('code');
    let reset;
    copy.hidden = false;
    copy.addEventListener('click', async () => {
      clearTimeout(reset);
      try {
        await navigator.clipboard.writeText(code.textContent);
        copy.textContent = copy.dataset.copied;
        status.textContent = copy.dataset.copied;
      } catch {
        const range = document.createRange();
        range.selectNodeContents(code);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        copy.textContent = copy.dataset.failed;
        status.textContent = copy.dataset.failed;
      }
      reset = setTimeout(() => {
        copy.textContent = label;
        status.textContent = '';
      }, 2200);
    });
  }
}
