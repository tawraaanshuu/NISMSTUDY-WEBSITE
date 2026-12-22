// Public December practice sets. Only the submitted paper returns feedback.
(async () => {
  const root = document.getElementById('freePractice');
  const esc = NISM_APP.escapeHtml;
  const params = new URLSearchParams(location.search);
  const slug = params.get('slug');
  const number = Number(params.get('paper'));
  const link = (s, p) => 'mock-tests.html?slug=' + encodeURIComponent(s) + (p ? '&amp;paper=' + p : '');
  const id = name => document.getElementById(name);
  const api = async (p_slug = null, p_paper = null, p_answers = null) => {
    const {supabaseUrl, supabaseAnonKey} = NISM_APP.cfg();
    const response = await fetch(supabaseUrl + '/rest/v1/rpc/free_practice', {
      method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(18000),
      headers: {apikey: supabaseAnonKey, 'Content-Type':'application/json'},
      body: JSON.stringify({p_slug, p_paper, p_answers})
    });
    if (!response.ok) throw Error('Practice unavailable');
    const data = await response.json();
    if (!Array.isArray(data) || !data.length) throw Error('No questions');
    return data;
  };
  const warning = '<p class="notice warn">This draft is under review. Some answers may be inaccurate. Check the <a href="free-materials.html" target="_blank" rel="noopener">official workbook</a> before relying on them.</p>';
  try {
    const sets = await api();
    const courses = [...new Map(sets.map(s => [s.slug,s.title])).entries()];
    const selected = courses.some(([key]) => key === slug) ? slug :
      (sets.find(s => s.checked) || sets[0]).slug;
    const list = sets.filter(s => s.slug === selected);
    const paper = list.find(s => s.paper === number && selected === slug);
    if (!paper) {
      root.innerHTML = '<div class="practice-head"><div><span class="kicker">Free practice</span><h1>Choose a practice set</h1>' +
        '<p class="muted">No sign-in or payment required. Get a score and explanations after you submit.</p></div>' +
        '<label class="label">Exam series<select id="practiceCourse">' +
        courses.map(([s,title]) => '<option value="'+esc(s)+'" '+(s===selected?'selected':'')+'>'+esc(title)+'</option>').join('') +
        '</select></label></div>' +
        (number ? '<p class="notice warn">That set is unavailable. Choose another below.</p>' : '') +
        '<div class="badge-row"><span class="pill info">'+list.length+' sets</span><span class="pill info">'+list.reduce((a,p)=>a+p.size,0)+' questions</span></div>' +
        '<div class="grid-3">' + list.map(p => '<article class="card card-hover course-card">' +
          '<div><span class="pill '+(p.checked?'ok':'warn')+'">'+(p.checked?'Workbook checked':'Draft · under review')+'</span></div>' +
          '<h3>Set '+String(p.paper).padStart(2,'0')+'</h3><div>'+p.size+' questions'+
          (p.size<p.target?' · partial set':'')+'</div><div class="actions"><a class="btn btn-primary btn-block" href="'+link(selected,p.paper)+'">Open set '+p.paper+' →</a></div></article>').join('')+'</div>';
      id('practiceCourse').onchange = e => { location.href = link(e.target.value); };
      return;
    }
    const rows = await api(slug, number);
    if (rows.length !== paper.size) throw Error('Set changed');
    const key = 'nism.practice.dec26.'+slug+'.'+number;
    let pos = 0, answers = {}, feedback = null, submitting = false;
    try {
      const saved = JSON.parse(sessionStorage.getItem(key));
      if (saved && rows[saved.pos] && saved.answers && typeof saved.answers === 'object') {
        pos = saved.pos;
        for (const q of rows) if (['A','B','C','D'].includes(saved.answers[q.n])) answers[q.n] = saved.answers[q.n];
      }
    } catch {}
    const save = () => { try {sessionStorage.setItem(key,JSON.stringify({pos,answers}));} catch {} };
    const labels = ['A','B','C','D'];
    const count = () => Object.keys(answers).length;
    const header = '<a class="btn btn-secondary" href="'+link(slug)+'">← All sets</a>' +
      '<h1>'+esc(paper.title)+' · Set '+number+'</h1>'+(paper.checked?'<p class="pill ok">Workbook checked</p>':warning);
    root.innerHTML = header + '<div id="practiceScore"></div><div id="practiceBody"></div>';
    function draw(focus = false) {
      const q = rows[pos], choice = answers[q.n], result = feedback?.[pos];
      const status = result ? (choice === result.answer ? 'Correct' : choice ? 'Incorrect' : 'Skipped') : '';
      id('practiceBody').innerHTML = '<div class="card quiz-question stack">' +
        '<div class="practice-row"><strong>Question '+(pos+1)+' of '+rows.length+'</strong><span id="answered">'+count()+' answered</span></div>'+
        '<progress max="'+rows.length+'" value="'+count()+'" aria-label="Answered"></progress>' +
        '<h2 id="prompt" tabindex="-1">'+esc(q.text)+'</h2><div class="option-list" role="group" aria-labelledby="prompt">'+
        q.options.map((o,i) => '<label class="option-item '+(result?.answer===labels[i]?'right-choice':'')+'">'+
        '<input type="radio" name="answer" value="'+labels[i]+'" '+(choice===labels[i]?'checked ':'')+(result?'disabled':'')+'>'+
        '<span><strong>'+labels[i]+'.</strong> '+esc(o)+'</span></label>').join('')+'</div>'+
        (result?'<div class="notice '+(status==='Correct'?'ok':'warn')+'"><strong>'+status+' · Answer '+esc(result.answer)+'</strong><p>'+esc(result.explanation)+'</p></div>':'')+
        '<div class="practice-row"><button class="btn btn-secondary" id="prev" '+(pos===0?'disabled':'')+'>Previous</button>'+
        '<button class="btn btn-primary" id="next" '+(pos===rows.length-1?'disabled':'')+'>Next →</button></div>'+
        '<details><summary>Jump to a question</summary><div class="jump">'+rows.map((r,i) =>
        '<button data-go="'+i+'" class="btn '+(answers[r.n]?'btn-primary':'btn-secondary')+'">'+(i+1)+'</button>').join('')+'</div></details>'+
        (result?'<button class="btn btn-secondary" id="retry">Try again</button>':
        '<button class="btn btn-primary btn-block" id="finish">Submit for scoring</button><div role="status" id="practiceMessage"></div>')+'</div>';
      const move = i => { if (!submitting && rows[i]) {pos=i; if(!feedback) save(); draw(true);} };
      id('prev').onclick = () => move(pos-1);
      id('next').onclick = () => move(pos+1);
      root.querySelectorAll('[data-go]').forEach(btn => { btn.onclick = () => move(Number(btn.dataset.go)); });
      if (focus) id('prompt').focus();
      if (result) {
        id('retry').onclick = () => {pos=0; answers={}; feedback=null; save(); id('practiceScore').innerHTML=''; draw(true);};
        return;
      }
      root.querySelectorAll('input[name="answer"]').forEach(input => {
        input.onchange = () => {
          answers[q.n] = input.value; save();
          id('answered').textContent = count()+' answered';
          root.querySelector('progress').value = count();
        };
      });
      id('finish').onclick = async () => {
        if (!count()) { id('practiceMessage').textContent='Choose at least one answer to score this set.'; return; }
        if (count()<rows.length && !confirm('Submit with '+(rows.length-count())+' unanswered? Skipped questions earn no points.')) return;
        submitting=true;
        root.querySelectorAll('input,button').forEach(el => {el.disabled=true;});
        id('practiceMessage').textContent='Checking your answers…';
        try {
          const review=await api(slug, number, answers);
          if (review.length!==rows.length || review.some((r,i)=>r.n!==rows[i].n || !labels.includes(r.answer))) throw Error('Set changed');
          feedback=review; pos=0;
          try {sessionStorage.removeItem(key);} catch {}
          const correct=review.filter(r=>answers[r.n]===r.answer).length;
          id('practiceScore').innerHTML='<div class="notice ok" tabindex="-1" id="result" role="status"><strong>'+correct+' / '+rows.length+' correct</strong> · '+(count()-correct)+' incorrect · '+(rows.length-count())+' skipped. Review each answer below.</div>';
          draw(); id('result').focus();
        } catch {
          feedback=null; draw();
          id('practiceMessage').textContent='Could not score this set. Your choices are still here. Please retry.';
        } finally { submitting=false; }
      };
    }
    draw();
  } catch {
    root.innerHTML='<p class="notice warn">Practice could not load. <a href="">Try again</a> or <a href="free-materials.html">open the workbooks</a>.</p>';
  }
})();
