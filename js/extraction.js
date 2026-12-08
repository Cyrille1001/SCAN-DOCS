// Champs par type de document + motifs de recherche (regex) appliqués au texte OCR.
const SEP = '\\s*[:.\\-]?\\s*';
const line = (labels, max = 45) => new RegExp('(?:' + labels + ')' + SEP + '([^\\n]{2,' + max + '})', 'i');
const num = labels => new RegExp('(?:' + labels + ')[^\\d\\n]{0,25}(\\d[\\d .,]*\\d|\\d)', 'i');
const DATE = [/(?:date)[^\d\n]{0,15}(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4})/i, /(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4})/];

const CHAMPS = [
  { k: 'date_cnt', l: 'Date CNT', p: DATE },
  { k: 'connaissement', l: 'Connaissement', p: [/(?:connaissement|b\/?l|bill of lading)\s*(?:n[o°]|num\w*|number)?[\s.:°\-]*([A-Z0-9][A-Z0-9\-\/]{4,})/i] },
  { k: 'fournisseur', l: 'Fournisseur', p: [line('fournisseur|coop[ée]rative|supplier')] },
  { k: 'n_tracteur', l: 'N° tracteur', p: [/(?:tracteur|camion|plaque|immat\w*)\s*(?:n[o°]|num\w*)?[\s.:°\-]*([A-Z0-9][A-Z0-9 \-]{3,14})/i] },
  { k: 'transporteur', l: 'Transporteur', p: [line('transporteur|transporter')] },
  { k: 'origine', l: 'Origine', p: [line('origine|provenance|origin')] },
  { k: 'sacs_acceptes', l: 'Sacs acceptés', p: [num('sacs? accept[ée]s?|accept[ée]s?')] },
  { k: 'poids_net_livre', l: 'Poids net livré (kg)', p: [num('poids net livr[ée]|net livr[ée]|livr[ée]')] },
  { k: 'poids_net_paye', l: 'Poids net payé (kg)', p: [num('poids net pay[ée]|net pay[ée]|pay[ée]')] },
  { k: 'certification', l: 'Certification (achat)', p: [line('achat'), line('certification')] },
  { k: 'proprietaire', l: 'Propriétaire', p: [line('propri[ée]taire|owner')] }
];
// Les deux types de documents partagent les mêmes champs
const FIELDS = { bulletin_sitapa: CHAMPS, ticket_sicosap: CHAMPS };
const TYPE_LABEL = { bulletin_sitapa: 'Bulletin SITAPA', ticket_sicosap: 'Ticket SICOSAP' };

const toNum = s => parseFloat(String(s).replace(/\s/g, '').replace(',', '.'));

const Extract = {
  fields: type => FIELDS[type],
  run(type, text) {
    const out = {};
    for (const f of FIELDS[type]) {
      for (const re of f.p) {
        const m = text.match(re);
        if (m) { out[f.k] = m[1].trim().replace(/\s{2,}/g, ' '); break; }
      }
    }
    return out;
  }
};
