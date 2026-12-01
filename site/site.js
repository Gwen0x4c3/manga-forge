for (const group of document.querySelectorAll('[data-tab-group]')) {
  const tablist = group.querySelector('[data-tabs]');
  const tabs = [...tablist.querySelectorAll('button')];
  const panels = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));

  function selectTab(index) {
    tabs.forEach((tab, position) => {
      const selected = position === index;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panels[position].hidden = !selected;
    });
  }

  tablist.setAttribute('role', 'tablist');
  tabs.forEach((tab, index) => {
    tab.setAttribute('role', 'tab');
    panels[index].setAttribute('role', 'tabpanel');
    panels[index].setAttribute('aria-labelledby', tab.id);
    tab.addEventListener('click', () => selectTab(index));
    tab.addEventListener('keydown', event => {
      const destinations = {
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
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
