import streamlit as st
import json
import re
import pandas as pd
import matplotlib.pyplot as plt
from io import BytesIO
from fpdf import FPDF
from fpdf.fonts import FontFace
from pypdf import PdfReader, PdfWriter

# NOUVEL IMPORT OFFICIEL GOOGLE GENAI
from google import genai 

# --- FONCTIONS DE TRAITEMENT ---

def anonymize_text(text):
    text = re.sub(r'(M\.|Mme)\s+[A-ZÀ-ÖØ-Þ\-\']+', '[PROFESSEUR]', text)
    return text

def normalize_string(s):
    return str(s).lower().strip()

def parse_bulletin(raw_text):
    lines = raw_text.split('\n')
    valid_pairs = []
    current_subject = "Matière inconnue"
    
    for line in lines:
        line = line.strip()
        if not line:
            continue
        if re.match(r'^[\d,\.\s]+$', line):
            continue
        if line.startswith('M. ') or line.startswith('Mme ') or line.startswith('*'):
            continue
        if len(line) < 30 and "classe" not in line.lower() and "groupe" not in line.lower():
            current_subject = line
        elif len(line) >= 30:
            appreciation_anonyme = anonymize_text(line)
            valid_pairs.append({
                "matiere": current_subject,
                "appreciation": appreciation_anonyme
            })
    return valid_pairs

def get_live_models(api_key):
    """Interroge Google pour récupérer la liste des modèles disponibles (Nouveau SDK)."""
    try:
        client = genai.Client(api_key=api_key)
        models_list = []
        for m in client.models.list():
            # CORRECTION : On utilise .supported_actions au lieu de .supported_generation_methods
            if "generateContent" in m.supported_actions:
                if "gemini" in m.name.lower():
                    clean_name = m.name.replace("models/", "")
                    models_list.append(clean_name)
        return sorted(models_list)
    except Exception as e:
        # Afficher l'erreur exacte dans le terminal pour faciliter le débogage
        print(f"Erreur lors de la récupération des modèles : {e}") 
        return []

def call_gemini_api(api_key, data, type_analyse, m_choisi):
    # Nouvelle syntaxe d'initialisation du client
    client = genai.Client(api_key=api_key)
    
    if type_analyse == "Classe":
        consigne_sujet = "Il s'agit du bilan global d'une CLASSE entière. Utilisez 'La classe', 'Le groupe'."
    else:
        consigne_sujet = "Il s'agit du bilan d'un ÉLÈVE. Évitez le mot 'élève'. Utilisez la 3ème personne du singulier ('On constate...', 'Il faut...')."

    prompt = f"""
    Analysez les appréciations suivantes.
    
    Règles strictes de rédaction :
    1. {consigne_sujet}
    2. Ne citez JAMAIS le nom des matières, globalisez le propos. Ne mettez AUCUN chiffre.
    3. Produisez DEUX appréciations générales :
       - "appreciation_detaillee" : Constat de la période, puis Attitude/Investissement, puis un Conseil.
       - "appreciation_synthetique" : Très courte, 1 ou 2 phrases maximum, allant à l'essentiel.

    Extrayez également les matières où sont mentionnés spécifiquement : 
    des bavardages, un problème de comportement, un manque de travail ou problème de méthode, des encouragements, ou des félicitations.

    Formatez votre réponse STRICTEMENT avec la structure JSON suivante :
    {{
      "positives": [{{"matiere": "...", "justification": "..."}}],
      "negatives": [{{"matiere": "...", "justification": "..."}}],
      "neutres": [{{"matiere": "...", "justification": "..."}}],
      "appreciation_detaillee": "...",
      "appreciation_synthetique": "...",
      "alertes": {{
          "bavardages": ["matiere1"],
          "probleme_comportement": ["matiere2"],
          "alerte_travail": ["matiere3"],
          "encouragements": ["matiere4"],
          "felicitations": ["matiere5"]
      }}
    }}

    Voici les appréciations : {json.dumps(data, ensure_ascii=False)}
    """

    try:
        # Nouvelle syntaxe d'appel pour la génération de contenu
        response = client.models.generate_content(
            model=m_choisi,
            contents=prompt,
            config={"response_mime_type": "application/json"}
        )
        return json.loads(response.text)
    except Exception as e:
        st.error(f"Erreur API Gemini ({m_choisi}) : {str(e)}")
        return None

def create_pdf(nom_cible, type_analyse, parsed_data, analysis_result, appreciation_manuelle):
    pdf = FPDF(format='A4')
    pdf.add_page()
    
    pdf.set_font("helvetica", style="B", size=14)
    titre = f"Bilan des Appreciations - {type_analyse} : {nom_cible}"
    pdf.cell(0, 8, titre.encode("latin-1", "replace").decode("latin-1"), new_x="LMARGIN", new_y="NEXT", align='C')
    pdf.ln(3)

    fig, ax = plt.subplots(figsize=(4, 3)) 
    categories = ["Pos", "Neu", "Neg"]
    counts = [len(analysis_result.get("positives", [])), len(analysis_result.get("neutres", [])), len(analysis_result.get("negatives", []))]
    ax.bar(categories, counts, color=['#2ecc71', '#95a5a6', '#e74c3c'])
    ax.set_title("Repartition", fontsize=10)
    
    img_buf = BytesIO()
    fig.savefig(img_buf, format='png', bbox_inches='tight')
    img_buf.seek(0)
    
    y_start = pdf.get_y()
    pdf.image(img_buf, x=10, y=y_start, w=65) 

    pdf.set_xy(80, y_start)
    pdf.set_font("helvetica", style="B", size=11)
    pdf.cell(0, 8, "Appreciation Generale :", new_x="LMARGIN", new_y="NEXT")
    pdf.set_xy(80, pdf.get_y())
    pdf.set_font("helvetica", size=10)
    app_gen = appreciation_manuelle.encode("latin-1", "replace").decode("latin-1")
    pdf.multi_cell(120, 5, app_gen)

    y_bottom_img = y_start + 50
    y_bottom_text = pdf.get_y()
    pdf.set_y(max(y_bottom_img, y_bottom_text) + 8)

    pdf.set_font("helvetica", style="B", size=12)
    pdf.cell(0, 8, "Detail des Appreciations par Matiere :", new_x="LMARGIN", new_y="NEXT")
    
    alertes = analysis_result.get("alertes", {})
    pos_mats = [normalize_string(x['matiere']) for x in analysis_result.get('positives', [])]
    neg_mats = [normalize_string(x['matiere']) for x in analysis_result.get('negatives', [])]
    
    bav_mats = [normalize_string(m) for m in alertes.get('bavardages', [])]
    cpt_mats = [normalize_string(m) for m in alertes.get('probleme_comportement', [])]
    trv_mats = [normalize_string(m) for m in alertes.get('alerte_travail', [])]
    enc_mats = [normalize_string(m) for m in alertes.get('encouragements', [])]
    fel_mats = [normalize_string(m) for m in alertes.get('felicitations', [])]

    pdf.set_font("helvetica", size=7) 
    col_widths = (30, 115, 9, 9, 9, 9, 9)
    alignments = ("LEFT", "LEFT", "CENTER", "CENTER", "CENTER", "CENTER", "CENTER")
    headings = ("Matiere", "Appreciation initiale", "Bav", "Cpt", "Trv", "Enc", "Fel")

    style_vert = FontFace(fill_color=(204, 255, 204))   
    style_rouge = FontFace(fill_color=(255, 204, 204))  
    style_blanc = FontFace(fill_color=(255, 255, 255))  

    with pdf.table(col_widths=col_widths, text_align=alignments) as table:
        row = table.row()
        for h in headings:
            row.cell(h)
            
        for item in parsed_data:
            mat = item['matiere']
            mat_norm = normalize_string(mat)
            app = item['appreciation']
            row = table.row()
            if mat_norm in pos_mats:
                row.cell(mat.encode("latin-1", "replace").decode("latin-1"), style=style_vert)
            elif mat_norm in neg_mats:
                row.cell(mat.encode("latin-1", "replace").decode("latin-1"), style=style_rouge)
            else:
                row.cell(mat.encode("latin-1", "replace").decode("latin-1"), style=style_blanc)
                
            row.cell(app.encode("latin-1", "replace").decode("latin-1"))
            row.cell("X" if mat_norm in bav_mats else "")
            row.cell("X" if mat_norm in cpt_mats else "")
            row.cell("X" if mat_norm in trv_mats else "")
            row.cell("X" if mat_norm in enc_mats else "")
            row.cell("X" if mat_norm in fel_mats else "")

    pdf.ln(3)
    pdf.set_font("helvetica", style="I", size=7)
    legende = "* Légende : Bav = Bavardages | Cpt = Comportement | Trv = Alerte Travail (manque ou méthode) | Enc = Encouragements | Fel = Félicitations"
    pdf.cell(0, 5, legende.encode("latin-1", "replace").decode("latin-1"), new_x="LMARGIN", new_y="NEXT", align='L')

    return bytes(pdf.output())


# --- CALLBACKS POUR L'INTERFACE ---
def changer_style_appreciation():
    res = st.session_state.analysis_result
    if st.session_state.choix_style == "Détaillée":
        st.session_state.appreciation_text = res.get("appreciation_detaillee", "")
    else:
        st.session_state.appreciation_text = res.get("appreciation_synthetique", "")

def ajouter_mention(mention):
    texte_actuel = st.session_state.appreciation_text.strip()
    if not texte_actuel.endswith(mention):
        st.session_state.appreciation_text = f"{texte_actuel} {mention}".strip()


# --- INTERFACE UTILISATEUR (STREAMLIT) ---

st.set_page_config(page_title="Analyse de Bulletins", layout="wide")

if 'raw_text_input' not in st.session_state:
    st.session_state.raw_text_input = ""

st.title("📊 Analyseur de Bulletins (Conforme RGPD)")

# --- CONFIGURATION BARRE LATÉRALE ---
st.sidebar.header("Configuration")
api_key = st.sidebar.text_input("Clé API Gemini :", type="password", help="Générez votre clé sur Google AI Studio.")

# Mécanisme de chargement dynamique des modèles en direct
if "liste_modeles" not in st.session_state:
    st.session_state["liste_modeles"] = ["gemini-3.1-flash-lite-preview"] # Valeur par défaut initiale

if api_key:
    if st.session_state.get("derniere_cle_utilisee") != api_key:
        with st.sidebar.spinner("Synchronisation des modèles..."):
            modeles_recuperes = get_live_models(api_key)
            if modeles_recuperes:
                st.session_state["liste_modeles"] = modeles_recuperes
                st.session_state["derniere_cle_utilisee"] = api_key
                st.sidebar.success("Modèles chargés avec succès !")
            else:
                st.sidebar.error("Clé invalide ou problème réseau.")

# Sélecteur dynamique de modèle
modele_choisi = st.sidebar.selectbox(
    "Modèle utilisé :", 
    options=st.session_state["liste_modeles"]
)

# --- ZONE PRINCIPALE DE TEXTE ---
raw_text = st.text_area("Collez ici le texte brut du bulletin :", height=200, key="raw_text_input")

if st.button("1. Extraire et Anonymiser les données"):
    if not raw_text:
        st.warning("Veuillez coller du texte.")
    else:
        parsed_data = parse_bulletin(raw_text)
        if not parsed_data:
            st.error("Aucune appréciation trouvée. Vérifiez le format.")
        else:
            st.session_state['parsed_data'] = parsed_data
            st.success(f"{len(parsed_data)} appréciations extraites et anonymisées avec succès.")
            st.markdown("### 📋 Tableau d'extraction brut")
            st.dataframe(parsed_data, use_container_width=True)

if 'parsed_data' in st.session_state:
    st.markdown("---")
    st.markdown("### 🤖 Analyse par l'Intelligence Artificielle")
    
    type_analyse = st.radio("Sélectionnez le type d'analyse :", ["Élève", "Classe"], horizontal=True)
    
    if st.button("2. Lancer l'analyse Gemini"):
        if not api_key:
            st.error("Veuillez entrer une clé API Gemini dans la barre latérale.")
        else:
            st.session_state['type_analyse'] = type_analyse 
            with st.spinner(f"Analyse en cours via {modele_choisi} (Mode {type_analyse})..."):
                # On passe le modèle choisi en paramètre
                result = call_gemini_api(api_key, st.session_state['parsed_data'], type_analyse, modele_choisi)
                
                if result:
                    st.session_state['analysis_result'] = result
                    st.session_state['appreciation_text'] = result.get("appreciation_detaillee", "")
                    st.success("Analyse terminée !")

if 'analysis_result' in st.session_state:
    result = st.session_state['analysis_result']
    type_analyse_actuel = st.session_state.get('type_analyse', 'Élève')
    
    st.markdown("### 📝 Proposition d'Appréciation Générale")
    
    st.radio("Style de rédaction :", ["Détaillée", "Synthétique"], 
             key="choix_style", on_change=changer_style_appreciation, horizontal=True)
    
    col_btn1, col_btn2, col_vide = st.columns([1, 1, 2])
    with col_btn1:
        st.button("🏅 + Félicitations", on_click=ajouter_mention, args=("Félicitations du conseil de classe.",))
    with col_btn2:
        st.button("👏 + Encouragements", on_click=ajouter_mention, args=("Encouragements du conseil de classe.",))
    
    appreciation_modifiee = st.text_area("Texte final (modifiable à la main) :", key="appreciation_text", height=150)
    
    st.markdown("### ⚠️ Points d'attention")
    alertes = result.get("alertes", {})
    colA, colB, colC = st.columns(3)
    
    with colA:
        st.metric("Bavardages", len(alertes.get("bavardages", [])))
        st.metric("Problème Comportement", len(alertes.get("probleme_comportement", [])))
    with colB:
        st.metric("Alerte Travail / Méthode", len(alertes.get("alerte_travail", [])))
    with colC:
        st.metric("Encouragements", len(alertes.get("encouragements", [])))
        st.metric("Félicitations", len(alertes.get("felicitations", [])))

    st.markdown("### 👁️ Prévisualisation de la Matrice")
    
    pos_mats = [normalize_string(x['matiere']) for x in result.get('positives', [])]
    neg_mats = [normalize_string(x['matiere']) for x in result.get('negatives', [])]
    
    bav_mats = [normalize_string(m) for m in alertes.get('bavardages', [])]
    cpt_mats = [normalize_string(m) for m in alertes.get('probleme_comportement', [])]
    trv_mats = [normalize_string(m) for m in alertes.get('alerte_travail', [])]
    enc_mats = [normalize_string(m) for m in alertes.get('encouragements', [])]
    fel_mats = [normalize_string(m) for m in alertes.get('felicitations', [])]

    table_preview = []
    for item in st.session_state['parsed_data']:
        mat = item['matiere']
        mat_norm = normalize_string(mat)
        app = item['appreciation']
        
        if mat_norm in pos_mats:
            bilan = "🟢 Positif"
        elif mat_norm in neg_mats:
            bilan = "🔴 Négatif"
        else:
            bilan = "⚪ Neutre"
            
        table_preview.append({
            "Matière": mat,
            "Bilan": bilan,
            "Appréciation": app,
            "Bav": "❌" if mat_norm in bav_mats else "",
            "Cpt": "❌" if mat_norm in cpt_mats else "",
            "Trv": "❌" if mat_norm in trv_mats else "",
            "Enc": "❌" if mat_norm in enc_mats else "",
            "Fel": "❌" if mat_norm in fel_mats else ""
        })
        
    st.dataframe(pd.DataFrame(table_preview), use_container_width=True)

    st.markdown("---")
    st.markdown("### 👁️ Exporter le Bilan PDF")
    
    label_input = "Nom de la classe :" if type_analyse_actuel == "Classe" else "Nom de l'élève :"
    
    col_input, col_btn = st.columns([3, 1])
    with col_input:
        nom_cible = st.text_input(label_input, value="")
    with col_btn:
        st.markdown("<div style='margin-top: 28px;'></div>", unsafe_allow_html=True)
        if st.button("✔️ Valider le nom"):
            st.success("Nom pris en compte !")
    
    nom_export = nom_cible if nom_cible.strip() != "" else "Anonyme"
    nom_fichier = f"bilan_{type_analyse_actuel.lower()}_{nom_export.replace(' ', '_')}.pdf"
    
    pdf_bytes = create_pdf(nom_export, type_analyse_actuel, st.session_state['parsed_data'], result, appreciation_modifiee)
    
    st.download_button(
        label="📄 Télécharger le Rapport A4",
        data=pdf_bytes,
        file_name=nom_fichier,
        mime="application/pdf"
    )

    st.markdown("---")
    
    if st.button("🔄 Remise à zéro (Nouvelle analyse)"):
        st.session_state.raw_text_input = "" 
        cles_a_supprimer = ['parsed_data', 'analysis_result', 'appreciation_text', 'choix_style', 'type_analyse']
        for cle in cles_a_supprimer:
            if cle in st.session_state:
                del st.session_state[cle]
        st.rerun()

# --- MODULE : FUSION DE PDF ---
st.markdown("---")
st.markdown("### 🗂️ Fusionner plusieurs bilans PDF")
st.caption("Importez ici les bilans individuels téléchargés précédemment pour les regrouper en un seul document.")

col_upload, col_sort = st.columns([2, 1])
with col_upload:
    uploaded_pdfs = st.file_uploader("Sélectionnez les PDF à fusionner", type="pdf", accept_multiple_files=True)
with col_sort:
    sort_order = st.radio("Ordre de tri des fichiers :", ["De A à Z", "De Z à A"], horizontal=True)

if uploaded_pdfs:
    if st.button("🔄 Fusionner les PDF"):
        reverse_sort = True if sort_order == "De Z à A" else False
        sorted_pdfs = sorted(uploaded_pdfs, key=lambda x: x.name, reverse=reverse_sort)
        
        merger = PdfWriter()
        for pdf in sorted_pdfs:
            merger.append(pdf)
        
        merged_pdf_bytes = BytesIO()
        merger.write(merged_pdf_bytes)
        merged_pdf_bytes.seek(0)
        
        st.success(f"{len(sorted_pdfs)} fichiers fusionnés avec succès dans l'ordre {sort_order} !")
        st.download_button(
            label="📥 Télécharger le PDF de la classe complète",
            data=merged_pdf_bytes,
            file_name="bilans_fusionnes_classe.pdf",
            mime="application/pdf"
        )