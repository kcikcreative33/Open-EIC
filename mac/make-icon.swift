// Draws the Open EIC app icon: a white rounded square with "EIC" in heavy
// type, the E and C black and the I red. Usage: swift make-icon.swift out.png [size]
import AppKit

let args = CommandLine.arguments
let out = args.count > 1 ? args[1] : "icon.png"
let size = CGFloat(args.count > 2 ? Double(args[2]) ?? 1024 : 1024)

let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size),
                           bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                           colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

// macOS icon grid: the tile sits inside a ~10% margin with a soft shadow.
let inset = size * 0.098
let tile = NSRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
let radius = tile.width * 0.225
let shadow = NSShadow()
shadow.shadowColor = NSColor.black.withAlphaComponent(0.28)
shadow.shadowBlurRadius = size * 0.022
shadow.shadowOffset = NSSize(width: 0, height: -size * 0.01)
NSGraphicsContext.current!.saveGraphicsState()
shadow.set()
NSColor.white.setFill()
NSBezierPath(roundedRect: tile, xRadius: radius, yRadius: radius).fill()
NSGraphicsContext.current!.restoreGraphicsState()
NSColor(white: 0.82, alpha: 1).setStroke()
let edge = NSBezierPath(roundedRect: tile.insetBy(dx: size * 0.002, dy: size * 0.002), xRadius: radius, yRadius: radius)
edge.lineWidth = size * 0.004
edge.stroke()

let red = NSColor(srgbRed: 0xe2 / 255.0, green: 0x23 / 255.0, blue: 0x30 / 255.0, alpha: 1)
let black = NSColor(srgbRed: 0.07, green: 0.07, blue: 0.07, alpha: 1)
let font = NSFont(name: "HelveticaNeue-CondensedBlack", size: size * 0.40)
    ?? NSFont.systemFont(ofSize: size * 0.40, weight: .black)
let text = NSMutableAttributedString()
for (ch, color) in [("E", black), ("I", red), ("C", black)] {
    text.append(NSAttributedString(string: ch, attributes: [.font: font, .foregroundColor: color, .kern: size * 0.006]))
}
let bounds = text.boundingRect(with: NSSize(width: size * 2, height: size), options: [.usesLineFragmentOrigin])
let textOrigin = NSPoint(x: tile.midX - bounds.width / 2, y: tile.midY - bounds.height / 2 + size * 0.045)
text.draw(at: textOrigin)

// a red bar under the letters, the accent edge of the app's panels
red.setFill()
let barW = tile.width * 0.56, barH = size * 0.035
NSBezierPath(roundedRect: NSRect(x: tile.midX - barW / 2, y: tile.minY + tile.height * 0.2, width: barW, height: barH),
             xRadius: barH / 2, yRadius: barH / 2).fill()

NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
