"""Zero-dependency pure-Python PowerPoint (.pptx) generator for Darts S.A.M overnight reviews.

Creates a valid widescreen (16:9) OOXML .pptx archive that opens cleanly in
Microsoft PowerPoint, Apple Keynote, Google Slides, and LibreOffice Impress.
"""

from pathlib import Path
from xml.sax.saxutils import escape
import zipfile


SLIDE_W = 12192000  # 13.333 in (16:9 widescreen)
SLIDE_H = 6858000   # 7.5 in

BG_HEX = "0F172A"      # Deep slate dark background
ACCENT_HEX = "22C55E"  # Darts-board emerald accent
TITLE_HEX = "F8FAFC"   # Crisp off-white
SUB_HEX = "94A3B8"     # Muted slate
BODY_HEX = "E2E8F0"    # Clean light body text
CODE_HEX = "A7F3D0"    # Soft mint for commands/code
CARD_HEX = "1E293B"    # Subtle card fill


def _para(text: str, size_pt: int = 16, color: str = BODY_HEX, bold: bool = False,
          bullet: bool = False, font: str = "Calibri", space_after: int = 6000) -> str:
    b_attr = ' b="1"' if bold else ""
    bu = '<a:buChar char="•"/>' if bullet else "<a:buNone/>"
    mar_l = ' marL="285750" indent="-171450"' if bullet else ""
    esc = escape(text)
    return (
        f'<a:p>'
        f'<a:pPr{mar_l}><a:spcAft><a:spcPts val="{space_after // 100}"/></a:spcAft>{bu}</a:pPr>'
        f'<a:r><a:rPr lang="en-GB" sz="{size_pt * 100}"{b_attr} dirty="0">'
        f'<a:solidFill><a:srgbClr val="{color}"/></a:solidFill>'
        f'<a:latin typeface="{font}"/>'
        f'</a:rPr><a:t>{esc}</a:t></a:r>'
        f'</a:p>'
    )


def _textbox(shape_id: int, name: str, x: int, y: int, cx: int, cy: int,
             paragraphs_xml: str, fill_hex: str | None = None) -> str:
    fill = (
        f'<a:solidFill><a:srgbClr val="{fill_hex}"/></a:solidFill>'
        if fill_hex else "<a:noFill/>"
    )
    return (
        f'<p:sp>'
        f'<p:nvSpPr><p:cNvPr id="{shape_id}" name="{escape(name)}"/>'
        f'<p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'
        f'<p:spPr>'
        f'<a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>'
        f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        f'{fill}'
        f'</p:spPr>'
        f'<p:txBody>'
        f'<a:bodyPr wrap="square" lIns="140000" tIns="100000" rIns="140000" bIns="100000"/>'
        f'<a:lstStyle/>'
        f'{paragraphs_xml}'
        f'</p:txBody>'
        f'</p:sp>'
    )


def _accent_bar(shape_id: int, x: int, y: int, cx: int, cy: int, color: str = ACCENT_HEX) -> str:
    return (
        f'<p:sp>'
        f'<p:nvSpPr><p:cNvPr id="{shape_id}" name="AccentBar"/>'
        f'<p:cNvSpPr/><p:nvPr/></p:nvSpPr>'
        f'<p:spPr>'
        f'<a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>'
        f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        f'<a:solidFill><a:srgbClr val="{color}"/></a:solidFill>'
        f'<a:ln><a:noFill/></a:ln>'
        f'</p:spPr>'
        f'</p:sp>'
    )


def _slide_xml(title: str, subtitle: str, bullets: list[str],
               code_block: str = "", footer: str = "Darts S.A.M — Overnight Agentic Review",
               is_cover: bool = False) -> str:
    shapes = []
    if is_cover:
        shapes.append(_accent_bar(2, 685800, 1800000, 120000, 2600000))
        shapes.append(_textbox(
            3, "CoverTitle", 960000, 1800000, 10500000, 1500000,
            _para(title, size_pt=40, color=TITLE_HEX, bold=True, space_after=12000)
            + _para(subtitle, size_pt=20, color=SUB_HEX, space_after=8000),
        ))
        if bullets:
            b_xml = "".join(_para(b, size_pt=16, color=BODY_HEX, bullet=True, space_after=8000) for b in bullets[:6])
            shapes.append(_textbox(4, "CoverMeta", 960000, 3450000, 10500000, 2400000, b_xml))
    else:
        shapes.append(_accent_bar(2, 550000, 420000, 11092000, 55000))
        title_p = _para(title, size_pt=28, color=TITLE_HEX, bold=True, space_after=4000)
        if subtitle:
            title_p += _para(subtitle, size_pt=14, color=SUB_HEX, space_after=4000)
        shapes.append(_textbox(3, "Title", 550000, 520000, 11092000, 1050000, title_p))

        body_h = 3450000 if code_block else 4600000
        # Fit bullets cleanly without overflow
        font_sz = 15 if len(bullets) <= 7 else 13
        b_xml = "".join(
            _para(b, size_pt=font_sz, color=BODY_HEX, bullet=True, space_after=6000)
            for b in bullets[:12]
        ) or _para("(No items)", size_pt=15, color=SUB_HEX)
        shapes.append(_textbox(4, "Body", 550000, 1580000, 11092000, body_h, b_xml, fill_hex=CARD_HEX))

        if code_block:
            c_lines = code_block.strip().splitlines()[:6]
            c_xml = "".join(
                _para(line, size_pt=11, color=CODE_HEX, font="Consolas", space_after=2000)
                for line in c_lines
            )
            shapes.append(_textbox(5, "Code", 550000, 5150000, 11092000, 1100000, c_xml, fill_hex="0B1220"))

    shapes.append(_textbox(
        6, "Footer", 550000, 6380000, 11092000, 350000,
        _para(footer, size_pt=10, color=SUB_HEX, space_after=0),
    ))

    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
        '<p:cSld>'
        f'<p:bg><p:bgPr><a:solidFill><a:srgbClr val="{BG_HEX}"/></a:solidFill>'
        '<a:effectLst/></p:bgPr></p:bg>'
        '<p:spTree>'
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/>'
        '<a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
        + "".join(shapes)
        + '</p:spTree></p:cSld>'
        '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>'
        '</p:sld>'
    )


def build_pptx(slides: list[dict], out_path: str | Path) -> Path:
    """Write a list of slide dicts to `out_path`.

    Each slide dict supports:
      - title (str)
      - subtitle (str, optional)
      - bullets (list[str], optional)
      - code (str, optional)
      - is_cover (bool, optional)
    """
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    n = len(slides)

    content_types = [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
        '<Default Extension="xml" ContentType="application/xml"/>',
        '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
        '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
        '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
        '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
    ]
    for i in range(1, n + 1):
        content_types.append(
            f'<Override PartName="/ppt/slides/slide{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
        )
    content_types.append("</Types>")

    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>'
        '</Relationships>'
    )

    pres_rels = [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>',
    ]
    sld_ids = []
    for i in range(1, n + 1):
        rid = f"rId{i + 2}"
        pres_rels.append(
            f'<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide{i}.xml"/>'
        )
        sld_ids.append(f'<p:sldId id="{255 + i}" r:id="{rid}"/>')
    pres_rels.append("</Relationships>")

    presentation_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
        '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
        f'<p:sldIdLst>{"".join(sld_ids)}</p:sldIdLst>'
        f'<p:sldSz cx="{SLIDE_W}" cy="{SLIDE_H}"/>'
        '<p:notesSz cx="6858000" cy="9144000"/>'
        '</p:presentation>'
    )

    slide_master_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
        '<p:cSld><p:spTree>'
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        '<p:grpSpPr/>'
        '</p:spTree></p:cSld>'
        '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" '
        'accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
        '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
        '</p:sldMaster>'
    )

    slide_master_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>'
        '</Relationships>'
    )

    slide_layout_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">'
        '<p:cSld name="Blank"><p:spTree>'
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        '<p:grpSpPr/>'
        '</p:spTree></p:cSld>'
        '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>'
        '</p:sldLayout>'
    )

    slide_layout_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>'
        '</Relationships>'
    )

    slide_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'
        '</Relationships>'
    )

    theme_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="DartsSAM">'
        '<a:themeElements>'
        '<a:clrScheme name="DartsSAM">'
        '<a:dk1><a:srgbClr val="0F172A"/></a:dk1><a:lt1><a:srgbClr val="F8FAFC"/></a:lt1>'
        '<a:dk2><a:srgbClr val="1E293B"/></a:dk2><a:lt2><a:srgbClr val="E2E8F0"/></a:lt2>'
        '<a:accent1><a:srgbClr val="22C55E"/></a:accent1><a:accent2><a:srgbClr val="38BDF8"/></a:accent2>'
        '<a:accent3><a:srgbClr val="F59E0B"/></a:accent3><a:accent4><a:srgbClr val="EF4444"/></a:accent4>'
        '<a:accent5><a:srgbClr val="A855F7"/></a:accent5><a:accent6><a:srgbClr val="14B8A6"/></a:accent6>'
        '<a:hlink><a:srgbClr val="38BDF8"/></a:hlink><a:folHlink><a:srgbClr val="94A3B8"/></a:folHlink>'
        '</a:clrScheme>'
        '<a:fontScheme name="DartsSAM">'
        '<a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>'
        '<a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>'
        '</a:fontScheme>'
        '<a:fmtScheme name="DartsSAM">'
        '<a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>'
        '<a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>'
        '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>'
        '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>'
        '</a:fmtScheme>'
        '</a:themeElements></a:theme>'
    )

    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", "".join(content_types))
        zf.writestr("_rels/.rels", root_rels)
        zf.writestr("ppt/presentation.xml", presentation_xml)
        zf.writestr("ppt/_rels/presentation.xml.rels", "".join(pres_rels))
        zf.writestr("ppt/slideMasters/slideMaster1.xml", slide_master_xml)
        zf.writestr("ppt/slideMasters/_rels/slideMaster1.xml.rels", slide_master_rels)
        zf.writestr("ppt/slideLayouts/slideLayout1.xml", slide_layout_xml)
        zf.writestr("ppt/slideLayouts/_rels/slideLayout1.xml.rels", slide_layout_rels)
        zf.writestr("ppt/theme/theme1.xml", theme_xml)
        for idx, s in enumerate(slides, start=1):
            xml = _slide_xml(
                title=s.get("title", ""),
                subtitle=s.get("subtitle", ""),
                bullets=s.get("bullets", []),
                code_block=s.get("code", ""),
                footer=s.get("footer", f"Darts S.A.M Overnight Review · Slide {idx}/{n}"),
                is_cover=bool(s.get("is_cover", False)),
            )
            zf.writestr(f"ppt/slides/slide{idx}.xml", xml)
            zf.writestr(f"ppt/slides/_rels/slide{idx}.xml.rels", slide_rels)

    return out
