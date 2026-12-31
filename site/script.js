// Worked example: the chosen question decides what is marked in the sources
// and which outcome is shown. Without this script the page shows every outcome
// and marks the first question.
const example = document.getElementById('example');
const radios = [...example.querySelectorAll('input[name="q"]')];

function show(question) {
  for (const el of example.querySelectorAll('.sources .m')) {
    el.classList.toggle('on', el.dataset.for === question);
  }
  for (const el of example.querySelectorAll('.note[data-for]')) {
    el.hidden = el.dataset.for !== question;
  }
  for (const sheet of example.querySelectorAll('.sheet')) {
    const marked = sheet.querySelectorAll('.m.on').length;
    sheet.querySelector('.state').textContent = `Read to the end. ${marked ? `${marked} ${marked === 1 ? 'passage' : 'passages'} marked.` : 'Nothing marked for this question.'}`;
  }
  for (const el of example.querySelectorAll('[data-outcome]')) {
    el.classList.toggle('show', el.dataset.outcome === question);
  }
}

for (const radio of radios) {
  radio.addEventListener('change', () => {
    show(radio.value);
    // On wide screens the questions stay in view beside the sources, so bring
    // the marked sentence into view too if it is off the screen.
    if (matchMedia('(min-width: 1000px)').matches) {
      example.querySelector('.sources .m.on')?.scrollIntoView({ block: 'nearest' });
    }
  });
}
// A browser may restore an earlier choice after a reload.
show(radios.find((radio) => radio.checked).value);
window.addEventListener('pageshow', () => show(radios.find((radio) => radio.checked).value));

// Copy the commands.
const copy = document.getElementById('copy');
const status = document.getElementById('copy-status');
const commands = document.getElementById('commands');
copy.hidden = false;
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(commands.textContent + '\n');
    status.textContent = 'Copied.';
  } catch {
    getSelection().selectAllChildren(commands);
    status.textContent = 'The commands are selected. Copy them with your keyboard.';
  }
});
