// Switch types the keyboard can be told about (magnetic table 252, one byte per key). The keyboard uses them to read
// the sensor right after a switch is replaced. Ids and names from the official driver (enum m5 and its English locale;
// a few names the locale lacks were translated here). 0 = what an untouched key reads.

export const SWITCHES: [id: number, name: string][] = [
  [0, 'Gateron'], [1, 'Magnetic Jade'], [2, 'Magnetic Jade Pro'], [3, 'Magnetic Jade Gaming'], [4, 'Heavenly King'],
  [5, 'Magneto'], [6, 'Cotai'], [7, 'Mechanical Switch'], [8, 'Magnetic White Switch'],
  [9, 'Magnetic Jade Customized'], [10, 'Magneto PRO'], [11, 'Heavenly King SE'], [12, 'Magneto RGB'],
  [13, 'Magneto POM'], [14, 'Magneto God'], [15, 'Kailh'], [16, 'TTC Magnet King'], [17, 'Crystal White'],
  [18, 'Orange Magnet'], [19, 'Newcomer'], [20, 'Soldier King'], [21, 'Aquarius'], [22, 'Magnetic Powder'],
  [23, 'Ice Mint'], [24, 'Star Attraction'], [25, 'Shine'], [26, 'Peach Crystal'], [27, 'Blue Jade'],
  [28, 'Magnetic Pole'], [29, 'Cherry Magnetic Crystal'], [30, 'Amethyst'], [31, 'Lightning'], [32, 'Crystal Blue'],
  [33, 'Ice Jade'], [34, 'Hejin'], [35, 'Magnetic Jade Low'], [36, 'Magnetic Rice'], [37, 'Haimu Arctic Switch'],
  [38, 'Qinghua'], [39, 'Gateron Blue Ice'], [40, 'White Jade Magnet'], [41, 'Gateron Storm'],
  [42, 'Gateron Dusk Butterfly'], [43, 'Thanos'], [44, 'Elf King'], [45, 'Kailh D30/D32'], [46, 'Red Sky Switch'],
  [47, 'Xuanwu Switch'], [48, 'ZaoDi Switch'], [50, 'Extreme magnetic pro'], [51, 'Longhua Magnetism'], [52, 'FL'],
  [53, 'Ruyi Switch'], [54, 'Kailh Pink'], [55, 'Tian Qing Switch'], [56, 'Pegasus Magnetic Switch'],
  [57, 'Phoenix Silent Magnetic Switch'], [58, 'RGB Magnetism'], [59, 'Omega Magnetism'], [60, 'KB009E Switch'],
  [61, 'Barbie Switch'], [62, 'Tianba Switch'], [64, 'Magnetic Jade Max'], [65, 'Star Magnetic Switch'],
  [66, 'Xuan Claw'], [67, 'Wind Chant'], [68, 'Purple Flame'], [69, 'Void Switch'], [70, 'Liyu Magnetism'],
  [73, 'Sea Blue'], [76, 'Lime Switch'], [77, 'Ice Jade Magnetic'], [78, 'Uncut Jade'], [79, 'Ice Jade Pro'],
  [80, 'Ice Cream Switch'], [81, 'Purple Magnetic Switch'], [83, 'Purple Nine Scepter'], [84, "God's Eye Switch"],
  [86, 'Taishan Switch'], [87, '8.0 Magnetic Crystal Switch'], [88, 'EPOMAKER Linear Magnetic Switch'],
  [89, 'Electromagnetic Switch'], [90, 'WOMIER Switch'], [91, 'Mochi Magnetic Switch'], [92, 'White Star'],
  [93, 'Cloud Jade Magnetic Switch'], [94, 'Jellyfish Magnetic Switch'], [95, 'Starlight'], [96, 'Purple Cloud'],
  [97, 'Pink Taishan'], [98, 'Light Green'], [99, 'Night Blue'], [100, 'Gateron Bottom-out'],
  [101, 'Gateron Silent'], [102, 'Light Green'], [105, 'Ice Silent V2 Magnetic Switch'], [106, 'Silent Switch'],
  [107, 'Cloud Cyan Switch'], [108, 'Click Spring Switch'], [109, 'Gateron Ice Jade'],
  [110, 'Water King Magnetic Switch'], [113, 'Purple Blade Switch'], [114, 'Qian Switch'], [115, 'BMW Switch'],
  [116, 'RX120-MX'], [117, 'Eight Treasures Switch'], [119, 'Seawood Silent'], [120, 'Peach Switch'],
  [121, 'Cloud Magnet Switch'], [122, 'Tianba AIR Switch'], [123, 'Blue Jade Magnetic Switch'],
  [125, 'Magnetic Crystal Switch'], [126, 'UFO Purple'], [127, 'OWlab Ti'], [128, 'Ice Magnet Ultra R2'],
  [129, 'WS Flux'], [130, 'Jade MAX'], [131, 'Double Star Switch'], [132, 'Tianqing Pro'],
  [133, 'Haimu Flounder Switch'], [134, 'Magnetic Switch V2'], [135, 'Crystal Field Magnetic Switch'],
  [136, 'Ice Isle Switch'], [137, 'Ruixun Magnetic Amber Switch'], [138, 'Black Magnetic Switch'],
  [139, 'Double Jade'], [140, 'High-Tech Red'], [141, 'Kingdom Axis Gaming'], [145, 'Xuhua'],
  [146, 'Wall Orange Switch'], [148, 'Moonlight Magnetic Switch V2'], [149, 'Nova Magnetic Switch'],
  [150, 'Moonlight Magnetic Switch Gram-force'], [152, 'Meow Meow Magnetic Switch'], [154, 'Xuhua Ice Shine'],
  [157, 'Freya'], [160, 'Ice Glacier Magnetic Switch'], [161, 'Astra Magnetic Switch'],
  [162, 'KYSONA Quartz Switch'], [164, 'Gametech Ice Shark N52 Magnet'], [169, 'Tianba Turbo Switch'],
]

export const switchName = (id: number) => SWITCHES.find(([i]) => i === id)?.[1] ?? `Switch ${id}`

/** The list in alphabetical order, as the switch-type menu shows it. */
export const SWITCHES_BY_NAME = [...SWITCHES].sort(([, a], [, b]) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
