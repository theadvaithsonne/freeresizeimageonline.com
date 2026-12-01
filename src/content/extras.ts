/**
 * Longer, page-specific writing that is only published where it has really been written (English for now), so a translated
 * page never gets filler. Every number about a named organisation was read in its own document; the sizes "that fit" were
 * measured. Update CHECKED when the rules are checked again.
 */
import examples from './examples.json';

export interface ExtraImage {
  src: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
}
export interface ExtraLink {
  text: string;
  href: string;
}
export type ExtraCell = string | ExtraLink;
export interface ExtraSection {
  title: string;
  paragraphs?: string[];
  bullets?: string[];
  table?: { head: string[]; rows: ExtraCell[][] };
  note?: string;
  links?: ExtraLink[];
  image?: ExtraImage;
}

const CHECKED = '2 December 2026';

const IBPS = { text: 'IBPS notification', href: 'https://www.ibps.in/wp-content/uploads/Detailed-Notification_CRP-PO-XVI_Final_V1_30.06.2026.pdf' };
const SSC = { text: 'SSC CHSL 2026 notice', href: 'https://ssc.gov.in/api/attachment/uploads/masterData/NoticeBoards/Notice_of_adv_chsl_2026.pdf' };
const PASSPORT_IN = {
  text: 'Passport Seva photo guidelines',
  href: 'https://mportal.passportindia.gov.in/pdf/Guidelines_for_ICAO_Compliant_Photographs_for_Passport_Applications.pdf',
};
const PASSPORT_UK = { text: 'GOV.UK', href: 'https://www.gov.uk/photos-for-passports' };

const at = (text: string, href: string): ExtraLink => ({ text, href });
const SIGNATURE_PAGE = at('Resize a signature', '/resize-signature/');

/** "In our test" sentence for a size page. The numbers: five studio portraits, 4:5, MozJPEG quality 75 (median). */
const fits = (size: string, width: number, height: number) =>
  `In our test with five studio portraits from NASA’s public image library, a photo in a 4:5 shape still looked good, at JPEG quality 75, up to about ${width} × ${height} pixels in ${size}. Busy scenes need more room, plain backgrounds less. For the sharpest result, set that width along with the file size.`;

/** A screenshot of the tool's own result (public/examples), made with NASA and NOAA's "Blue Marble" picture of Earth. */
const picture = (key: keyof typeof examples, alt: string, caption: string): ExtraImage => {
  const { src, width, height } = examples[key];
  return { src, width, height, alt, caption };
};
const CREDIT = 'Sample picture: NASA/NOAA “Blue Marble”.';

const size = (key: keyof typeof examples, label: string, width: number, height: number, paragraphs: string[], links: ExtraLink[] = []): ExtraSection[] => [
  {
    title: `What fits in ${label}`,
    paragraphs: [fits(label, width, height), ...paragraphs],
    links,
    image: picture(key, `The tool’s result card: a sample picture saved as exactly ${label}`, `The tool’s own result for a ${label} file. ${CREDIT}`),
  },
];

const EN: Record<string, ExtraSection[]> = {
  home: [
    {
      title: 'See the difference before you download',
      paragraphs: ['Press Compare on any result to slide between your original and the new picture, with both sizes written underneath.'],
      image: picture('compare', 'Before and after view: a sample picture of Earth, original on one side and the 50 KB result on the other', `The tool’s own before-and-after view. ${CREDIT}`),
    },
  ],

  pixels: [
    {
      title: 'Resize pixels and file size together',
      paragraphs: [
        'Many forms ask for both, for example 200 × 230 pixels and a file of 50 KB. Type the width and height, tick Limit the file size and enter the number of KB. The picture keeps exactly those pixels and the file comes out at exactly that size.',
      ],
      bullets: [
        'If those pixels cannot fit in that size, even at low quality, the tool keeps your pixels and tells you the smallest size it could make.',
        'To fill a shape without stretching it, turn off Lock aspect ratio and choose Crop to fill the box.',
      ],
      image: picture('pixels', 'The tool’s result card: a sample picture resized to exactly 600 × 600 pixels', `A popular size button gives exactly 600 × 600 pixels. ${CREDIT}`),
    },
    {
      title: 'Common pixel sizes and where they are used',
      table: {
        head: ['Pixels', 'Used for', 'Source'],
        rows: [
          ['140 × 60', 'IBPS signature (preferred), 10–20 KB', IBPS],
          ['200 × 230', 'IBPS photograph (preferred), 20–50 KB', IBPS],
          ['630 × 810', 'India passport application photo', PASSPORT_IN],
          ['600 × 750 or more', 'UK passport digital photo, 50 KB to 10 MB', PASSPORT_UK],
          ['1280 × 720', 'HD screen, 16:9 video frame', '—'],
          ['1920 × 1080', 'Full HD screen and wallpaper', '—'],
          ['1080 × 1080', 'Square social media post', at('Social media sizes', '/social-media-image-sizes/')],
        ],
      },
      note: `Exam and passport rules checked on ${CHECKED}. Read your own application's instructions: they can change.`,
    },
    {
      title: 'Resize without losing quality or cropping',
      paragraphs: [
        'Making a picture smaller keeps it sharp, because the tool shrinks it with a high-quality filter. For photos choose JPG or WebP with quality 85 or higher; PNG keeps every pixel of the resized picture exactly.',
        'To keep the whole picture without cropping, choose Fit inside the box.',
      ],
    },
    {
      title: 'Increase or reduce the pixel size',
      paragraphs: [
        'To reduce it, type a smaller width and the height follows. To increase it, type a larger one. Enlarging cannot add detail that was never there, so an enlarged photo looks softer.',
        'For pixel art, open More options, tick Keep sharp pixels and save as PNG: edges stay crisp instead of being smoothed.',
      ],
    },
    {
      title: 'Pixels, DPI and print size',
      paragraphs: [
        'DPI only matters on paper: the same pixels print larger at 150 DPI than at 300 DPI. A 3.5 × 4.5 cm photo at 300 DPI needs about 413 × 531 pixels. Under More options you can write the DPI into a JPG or PNG file.',
      ],
      links: [at('Resize in cm', '/resize-image-in-cm/'), at('cm to pixels', '/cm-to-pixels/'), at('Inches to pixels', '/inches-to-pixels/')],
    },
    {
      title: 'Check a picture’s pixel size, on any phone or computer',
      paragraphs: [
        'Add the picture to the tool: its width and height in pixels appear next to the file name before you change anything.',
        'It works the same way in a phone browser. Open this page, choose the photo from your gallery and download the result; there is no app and no account.',
      ],
    },
  ],

  kb10: size('kb10', '10 KB', 220, 280, [
    'The IBPS signature upload takes 10 to 20 KB, with 140 × 60 pixels preferred, and SSC asks for a JPG signature of 10 to 20 KB. When a form gives a range like that, 15 KB is a safer choice than its lowest number.',
  ], [SIGNATURE_PAGE, at('Make a 15 KB file', '/resize-image-to-15kb/')]),
  kb15: size('kb15', '15 KB', 290, 370, [
    '15 KB sits in the middle of the 10 to 20 KB range that IBPS and SSC use for signatures, so it stays valid whichever way a portal counts bytes. A signature at 140 × 60 pixels needs only a few KB, so its quality stays high.',
  ], [SIGNATURE_PAGE]),
  kb20: size('kb20', '20 KB', 350, 440, [
    '20 KB is the top of the signature range for IBPS and SSC. For an IBPS photograph it is the bottom of the range (20 to 50 KB), so for a photo choose a size inside the range, such as 40 KB.',
    'To get a 20 KB signature: photograph it on white paper in good light, add the picture, use the crop button next to the file name to cut close to the ink, set 140 × 60 pixels if your form asks for it, and resize.',
  ], [SIGNATURE_PAGE, at('Photo size for online forms', '/guides/photo-size-for-online-forms/')]),
  kb25: size('kb25', '25 KB', 400, 500, [
    'A 25 KB photograph falls inside IBPS’s 20 to 50 KB range. At their preferred 200 × 230 pixels there is room to spare, so the face keeps its detail.',
  ]),
  kb30: size('kb30', '30 KB', 460, 570, [
    '30 KB leaves a margin on both sides of IBPS’s 20 to 50 KB photo range, which helps when you cannot tell how a portal counts a kilobyte.',
    'For a profile picture, 400 × 400 pixels fits comfortably at this size.',
  ]),
  kb50: size('kb50', '50 KB', 640, 800, [
    'Three common rules meet at 50 KB: it is the upper limit for an IBPS photograph (20 to 50 KB), the lower limit of an IBPS handwritten declaration (50 to 100 KB) and the smallest file the UK passport service accepts for a digital photo (50 KB to 10 MB, at least 600 × 750 pixels). Our test shows 600 × 750 stays clear at 50 KB.',
  ], [at('Photo size for online forms', '/guides/photo-size-for-online-forms/')]),
  kb100: size('kb100', '100 KB', 990, 1240, [
    'IBPS allows 50 to 100 KB for the handwritten declaration, with 800 × 400 pixels preferred. A declaration is mostly white paper, so it fits easily; photograph it flat, in even light, and crop to the writing.',
  ]),
  kb150: size('kb150', '150 KB', 1270, 1580, [
    'For a website or blog, a picture about 1200 pixels wide usually fits in 150 KB and loads quickly on mobile data.',
  ], [at('Reduce image size without losing quality', '/guides/reduce-image-size/')]),
  kb200: size('kb200', '200 KB', 1510, 1890, [
    'A full-width picture of about 1600 pixels for an article or a listing usually fits in 200 KB with good quality. If your photo is already smaller than 200 KB, “Make the file exactly this size” fills it up to 200 KB; untick it to keep the file small.',
  ]),
  kb300: size('kb300', '300 KB', 1940, 2420, [
    'A 1920 × 1080 banner or wallpaper usually fits in 300 KB at good quality. Pictures with fine texture, such as foliage or fabric, may need to be a little smaller.',
  ]),
  kb500: size('kb500', '500 KB', 2590, 3240, [
    'A 1920 × 1080 picture fits in 500 KB with quality to spare. A 12-megapixel phone photo (about 4000 × 3000) usually needs to be a little smaller or a little lower in quality.',
  ]),
  mb1: size('mb1', '1 MB', 3700, 4700, [
    'That is more pixels than a 12-megapixel phone photo, so portrait-style photos often keep their full size at 1 MB. Detailed scenes may still need to be smaller.',
  ]),
  mb2: size('mb2', '2 MB', 4000, 5000, [
    'Every portrait in our test fitted at that 20-megapixel size, the largest we tried, so most phone photos keep their full dimensions. This helps with email, where several attachments add up.',
  ], [at('Compress many photos at once', '/bulk-image-resizer/')]),
  mb5: [
    {
      title: 'What fits in 5 MB',
      paragraphs: [
        'In our test with studio portraits, even 4000 × 5000 pixels fitted in 2 MB, so at 5 MB a typical phone photo keeps its full dimensions and high quality. A 5 MB limit mainly matters for large camera files and long panoramas.',
        'For email, untick “Make the file exactly this size” so that a small photo stays small.',
      ],
    },
  ],

  about: [
    {
      title: 'How resizing and compression work',
      bullets: [
        'Your browser reads the picture. Nothing is uploaded.',
        'Resizing uses Pica, a high-quality filter; with Keep sharp pixels ticked it copies the nearest pixel instead.',
        'JPG, PNG and WebP files are normally written by MozJPEG, OxiPNG and libwebp running inside your browser.',
        'With a file size, the tool searches for the highest quality that fits. If you did not choose the pixel size, it may also make the picture smaller.',
        'For an exact file size, the unused bytes are filled with data every viewer skips (a comment in a JPG, a private block in PNG and WebP). The picture itself does not change.',
        'Details such as location and camera model are not copied into the result.',
      ],
    },
  ],

  forms: [
    {
      title: 'Official upload rules we checked',
      table: {
        head: ['Application', 'Photograph', 'Signature', 'Source'],
        rows: [
          ['IBPS bank exams (PO, clerk)', '200 × 230 px preferred, 20–50 KB, JPG', '140 × 60 px preferred, 10–20 KB, JPG', IBPS],
          ['SSC', 'Taken live inside the application', 'JPG, 10–20 KB, about 6.0 × 2.0 cm', SSC],
          ['India passport', '630 × 810 px, colour', '—', PASSPORT_IN],
          ['UK passport (digital photo)', 'At least 600 × 750 px, 50 KB to 10 MB', '—', PASSPORT_UK],
        ],
      },
      bullets: [
        'IBPS also asks for a left thumb impression (240 × 240 px, 20–50 KB) and a handwritten declaration (800 × 400 px, 50–100 KB).',
        'One annexure of the SSC notice gives the signature as 4.0 × 2.0 cm instead of 6.0 × 2.0 cm, so follow the line in your own application.',
      ],
      note: `Checked on ${CHECKED} in the documents linked above. Rules change from one notification to the next: always read yours.`,
      links: [at('Resize a photo to 50 KB', '/resize-image-to-50kb/'), SIGNATURE_PAGE, at('Resize in pixels', '/resize-image-in-pixels/')],
    },
  ],
};

export function extraSections(lang: string, key: string): ExtraSection[] {
  return lang === 'en' ? (EN[key] ?? []) : [];
}
