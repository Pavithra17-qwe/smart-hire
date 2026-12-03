export const DOCUMENT_REQUIREMENTS = [
    { key: 'tenth',       label: '10th Marksheet',               required: true },
    { key: 'twelfth',     label: 'Intermediate Marksheet',       required: true },
    { key: 'btech',       label: 'Graduation Marksheet',         required: true },
    { key: 'provisional', label: 'Provisional Certificate',      required: true },
    { key: 'aadhaar',     label: 'Aadhaar Card',                 required: true },
    { key: 'pan',         label: 'PAN Card',                     required: true },
    { key: 'payslips',    label: 'Latest 3 Months Payslips',     required: false },
    { key: 'experience',  label: 'Experience Certificate(s)',    required: false },
    { key: 'offerLetter', label: 'Offer Letter (Latest)',        required: false },
  ] as const;
  
  export const MAX_DOC_BYTES = 5 * 1024 * 1024;
  export const ALLOWED_DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];