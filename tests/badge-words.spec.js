const { test, expect } = require('@playwright/test');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The badge words are shouted across a street and compared by ear and eye.
// These checks run in plain Node: no page is needed.

const source = fs.readFileSync(path.join(__dirname, '..', 'docs', 'js', 'badgeWords.js'), 'utf8');
const [ADJ, NOUN] = JSON.parse(vm.runInNewContext(source + ';JSON.stringify([BADGE_ADJECTIVES, BADGE_NOUNS])'));
const ALL = [...ADJ, ...NOUN];

// A simple Metaphone: the consonant sounds of a word.
function metaphone(w){
  let s=w.toUpperCase().replace(/[^A-Z]/g,'');
  s=s.replace(/^(KN|GN|PN|AE|WR)/,m=>m[1]).replace(/^X/,'S').replace(/^WH/,'W');
  let o='';const V='AEIOU';
  for(let i=0;i<s.length;i++){
    const c=s[i],p=s[i-1]||'',n=s[i+1]||'',nn=s[i+2]||'';
    if(c===p&&c!=='C')continue;
    if(V.includes(c)){if(i===0)o+='A';continue;}
    switch(c){
      case 'B': if(!(p==='M'&&i===s.length-1))o+='B';break;
      case 'C': if(n==='H'){o+='X';i++;}else if(n&&'IEY'.includes(n))o+='S';else o+='K';break;
      case 'D': if(n==='G'&&nn&&'IEY'.includes(nn)){o+='J';i++;}else o+='T';break;
      case 'G': if(n==='H'){ if(i===0)o+='K'; i++;} else if(n==='N'&&i+2>=s.length){} else if(n&&'IEY'.includes(n))o+='J';else o+='K';break;
      case 'H': if(n&&V.includes(n)&&!V.includes(p))o+='H';break;
      case 'K': if(p!=='C')o+='K';break;
      case 'P': if(n==='H'){o+='F';i++;}else o+='P';break;
      case 'Q': o+='K';break;
      case 'S': if(n==='H'){o+='X';i++;}else o+='S';break;
      case 'T': if(n==='H'){o+='0';i++;}else if(n==='C'&&nn==='H'){}else o+='T';break;
      case 'V': o+='F';break;
      case 'W': case 'Y': if(n&&V.includes(n))o+=c;break;
      case 'X': o+='KS';break;
      case 'Z': o+='S';break;
      default: o+=c;
    }
  }
  return o;
}
// The first vowel sound, coarsely. Metaphone alone ignores vowels, which would
// call "cat", "coat" and "kite" the same word.
function vowel(w){
  const m=w.replace(/^y/,'').replace(/qu/,'q').match(/([aeiouy]+)(w|gh)?(r?)/);
  if(!m)return '';
  let v=m[1];const t=m[2]||'',r=m[3];
  if(t==='w')v+='w';
  if(r&&/^(a|ai|ea|ee|e?a)$/.test(v))return 'AR';
  if(r&&/^(e|i|u|y)$/.test(v))return 'UR';
  if(/^(ou|ow)/.test(v))return 'OU';
  if(/^(oi|oy)/.test(v))return 'OI';
  if(/^(au|aw)/.test(v))return 'O';
  if(/^(oo|ue|ui|ew|u)/.test(v))return 'U';
  if(/^(ai|ay|ei|ey|a)/.test(v))return 'A';
  if(/^(ea|ee|ie|eo|e)/.test(v))return 'E';
  if(/^(oa|oe|o)/.test(v))return 'O';
  return 'I';
}
function oneApart(a,b){
  if(a===b)return true; if(Math.abs(a.length-b.length)>1)return false;
  let i=0;while(i<a.length&&a[i]===b[i])i++;
  if(a.length===b.length)return a.slice(i+1)===b.slice(i+1);
  const [l,s]=a.length>b.length?[a,b]:[b,a];return l.slice(i+1)===s.slice(i);
}

const soundKey = w => metaphone(w) + ':' + vowel(w);

// What is left after a common ending, to catch near twins ("rolled", "rolling").
const root=w=>{let r=w.replace(/(ing|ed|ish|ful|less|like|ery|er|al|ly|en|y|s)$/,'');if(r.length<3)r=w;return r.replace(/([b-df-hj-np-tv-z])\1$/,'$1').replace(/e$/,'')};

// Words that sound alike in ways the key above cannot see.
const HOMOPHONES = ('sun son,one won,sea see,pale pail,sail sale,bear bare,knight night,flour flower,' +
    'mail male,hare hair,beet beat,petal pedal,pedal peddle,coral choral,metal medal,carrot carat,' +
    'cymbal symbol,creek creak,leek leak,peak peek,wail whale,tail tale,brake break,bough bow,' +
    'route root,cellar seller,berry bury,lute loot,martin marten,prey pray,mantel mantle,' +
    'horse hoarse,rain reign,ant aunt,hole whole,idle idol,pear pair,deer dear,knot not,' +
    'wood would,steel steal,vane vein,maize maze').split(',').map(p => p.split(' '));

// Private names and words that must never be shouted as part of a badge.
const NEVER = ('black white brown yellow fat dumb pig ass cow dog rat snake toad worm ape monkey ' +
    'gun knife bomb fire riot mask badge flag march strike shield arrow sword police safe trusted ' +
    'verified official dead blood sick kill help stop run').split(' ');

test('each list holds exactly 1,024 plain lower-case words', () => {
    for (const list of [ADJ, NOUN]) {
        expect(list).toHaveLength(1024);
        expect(list.filter(w => !/^[a-z]{3,9}$/.test(w))).toEqual([]);
    }
});

test('no word appears twice, in one list or across both', () => {
    expect(ALL.filter((w, i) => ALL.indexOf(w) !== i)).toEqual([]);
});

test('no two words in a list are one letter apart or near twins', () => {
    const bad = [];
    for (const list of [ADJ, NOUN]) {
        for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
                const a = list[i], b = list[j];
                if (oneApart(a, b) || root(a) === root(b)) bad.push(a + ' ' + b);
            }
        }
    }
    expect(bad).toEqual([]);
});

test('no two words in either list sound alike', () => {
    const seen = new Map();
    const bad = [];
    for (const w of ALL) {
        const k = soundKey(w);
        if (seen.has(k)) bad.push(seen.get(k) + ' ' + w);
        seen.set(k, w);
    }
    expect(bad).toEqual([]);
    expect(HOMOPHONES.filter(([a, b]) => ALL.includes(a) && ALL.includes(b))).toEqual([]);
});

test('none of the words that must stay out is in a list', () => {
    expect(NEVER.filter(w => ALL.includes(w))).toEqual([]);
});

// A change here changes the badge of every event already announced.
test('the two lists are exactly the shipped ones', () => {
    const hash = list => crypto.createHash('sha256').update(list.join(' ')).digest('hex');
    expect(hash(ADJ)).toBe('f1cdee30ea18f9c8785e21d10124095e6a56351473983adf416322f145b237e3');
    expect(hash(NOUN)).toBe('c68a856d992fa8bec11972290b9bd541546fccd664c390ad17706789d709b72b');
});
