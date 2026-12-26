const fs = require('node:fs');
const { icons } = require('lucide');
const map = {
  folder:'FolderOpen', more:'Ellipsis', x:'X', search:'Search', capture:'Scan', edit:'Pencil', grid:'LayoutGrid', list:'List',
  filter:'ListFilter', chevron:'ChevronRight', down:'ChevronDown', check:'Check', pin:'Pin', pinOff:'PinOff', eye:'Eye', trash:'Trash2',
  settings:'Settings', globe:'Globe', clipboard:'Clipboard', download:'Download', shield:'ShieldCheck', image:'Image', file:'File',
  video:'Film', audio:'Music',pdf:'FileText',archive:'FileArchive',document:'Files',text:'FileText',arrowLeft:'ArrowLeft',
  arrowRight:'ArrowRight',external:'ExternalLink',keyboard:'Keyboard',refresh:'RefreshCw',plus:'Plus',save:'Save',
  info:'Info',alert:'TriangleAlert',copy:'Copy',history:'History',grip:'GripVertical',enter:'CornerDownLeft',clock:'Clock',
  sun:'Sun',moon:'Moon',monitor:'Monitor',rotate:'RotateCw',undo:'Undo2',redo:'Redo2',crop:'Crop',minus:'Minus',
  zoom:'ZoomIn',arrowUp:'ArrowUp',lock:'LockKeyhole',sort:'ArrowDownWideNarrow',convert:'Replace',chevronLeft:'ChevronLeft',
  expand:'Maximize2'
};
const entries=Object.entries(map).map(([label, name])=>{
  if(!icons[name]) throw Error(name);
  return '  '+label+': '+JSON.stringify(icons[name])+',';
});
fs.writeFileSync('sleight/shared/glyphs.js', '// Lucide. License in vendor/LICENSE-LUCIDE.txt. Only bundled icons are included.\nexport const glyphs = {\n'+entries.join('\n')+'\n};\n');
