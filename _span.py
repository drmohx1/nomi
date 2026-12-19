p = 'app.js'
s = open(p).read()
old = """      const totalH = num('total'), deepH = num('deep'), remH = num('rem');
      const printed = (totalH != null && deepH != null && remH != null)
        ? { deep: deepH * 60, light: (totalH - deepH - remH) * 60, rem: remH * 60 }
        : null;
      let ext = null;
      if (totalH != null) {
        btn.textContent = '\\u0639\\u0645 \\u0627\\u0642\\u0631\\u0623 \\u0631\\u0633\\u0645 \\u0627\\u0644\\u0645\\u0631\\u0627\\u062d\\u0644...';
        try { ext = await extractHypnogram(file, Math.round(totalH * 60)); }"""
new = """      const totalH = num('total'), deepH = num('deep'), lightH = num('light'), remH = num('rem');
      const bedM = num('bed'), wakeM = num('wake');
      // the chart spans the night on the bed-to-wake clock, which survives OCR better than the printed total
      const spanMin = (bedM != null && wakeM != null)
        ? (((wakeM - bedM) + 1440) % 1440)
        : (totalH != null ? Math.round(totalH * 60) : null);
      const printed = (deepH != null && lightH != null && remH != null)
        ? { deep: deepH * 60, light: lightH * 60, rem: remH * 60 }
        : null;
      let ext = null;
      if (spanMin && spanMin > 60) {
        btn.textContent = '\\u0639\\u0645 \\u0627\\u0642\\u0631\\u0623 \\u0631\\u0633\\u0645 \\u0627\\u0644\\u0645\\u0631\\u0627\\u062d\\u0644...';
        try { ext = await extractHypnogram(file, spanMin); }"""
assert old in s, 'block not found'
s = s.replace(old, new)
open(p, 'w').write(s)
print('app patched')
