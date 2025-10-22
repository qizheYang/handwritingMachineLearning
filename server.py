#!/usr/bin/env python3
from flask import Flask, render_template, request, jsonify, send_file
import os
import base64
import json
from datetime import datetime
import zipfile
import io
import random
from PIL import Image
import numpy as np

app = Flask(__name__)

# Configuration - saves to 'set' folder
DATA_DIR = os.path.join(os.path.dirname(__file__), 'set')
METADATA_FILE = os.path.join(DATA_DIR, 'metadata.json')

# Create data directories
for subdir in ['single_lower', 'single_upper', 'double', 'triple', 'words_lowercase', 'words_capitalized', 'proper_nouns']:
    os.makedirs(os.path.join(DATA_DIR, subdir), exist_ok=True)

def load_metadata():
    if os.path.exists(METADATA_FILE):
        with open(METADATA_FILE, 'r', encoding='utf-8') as f:
            return json.load(f)
    return {
        'total_saved': 0,
        'current_index': 0,
        'samples': {}
    }

def save_metadata(metadata):
    with open(METADATA_FILE, 'w', encoding='utf-8') as f:
        json.dump(metadata, f, indent=2, ensure_ascii=False)

def load_wordlist():
    wordlist_path = os.path.join('static', 'prompts', 'wordlist.json')
    try:
        with open(wordlist_path, 'r', encoding='utf-8') as f:
            data = json.load(f)
            return data.get('words', []), data.get('proper_nouns', [])
    except FileNotFoundError:
        return [], []

def auto_crop_image(image_bytes, padding=20):
    """
    Automatically crop the image to the bounding box of the drawn content
    with some padding, maintaining aspect ratio suitable for handwriting.
    """
    # Open image from bytes
    img = Image.open(io.BytesIO(image_bytes))
    
    # Convert to numpy array
    img_array = np.array(img)
    
    # If RGBA, check alpha channel; if RGB, check if not white
    if img_array.shape[2] == 4:  # RGBA
        # Find non-transparent pixels
        mask = img_array[:, :, 3] > 0
    else:  # RGB
        # Find non-white pixels (assuming white background)
        mask = ~np.all(img_array == 255, axis=2)
    
    # Find bounding box
    rows = np.any(mask, axis=1)
    cols = np.any(mask, axis=0)
    
    if not rows.any() or not cols.any():
        # Empty image, return small white image
        empty_img = Image.new('RGB', (100, 100), 'white')
        output = io.BytesIO()
        empty_img.save(output, format='PNG')
        return output.getvalue()
    
    row_min, row_max = np.where(rows)[0][[0, -1]]
    col_min, col_max = np.where(cols)[0][[0, -1]]
    
    # Add padding
    row_min = max(0, row_min - padding)
    row_max = min(img_array.shape[0], row_max + padding)
    col_min = max(0, col_min - padding)
    col_max = min(img_array.shape[1], col_max + padding)
    
    # Crop the image
    cropped_array = img_array[row_min:row_max+1, col_min:col_max+1]
    cropped_img = Image.fromarray(cropped_array)
    
    # Convert to RGB if RGBA
    if cropped_img.mode == 'RGBA':
        # Create white background
        rgb_img = Image.new('RGB', cropped_img.size, (255, 255, 255))
        rgb_img.paste(cropped_img, mask=cropped_img.split()[3])  # Use alpha as mask
        cropped_img = rgb_img
    
    # Resize to a standard height while maintaining aspect ratio
    # This makes the dataset more uniform
    target_height = 128
    aspect_ratio = cropped_img.width / cropped_img.height
    target_width = int(target_height * aspect_ratio)
    
    # Ensure minimum width
    target_width = max(target_width, 64)
    
    resized_img = cropped_img.resize((target_width, target_height), Image.Resampling.LANCZOS)
    
    # Save to bytes
    output = io.BytesIO()
    resized_img.save(output, format='PNG')
    return output.getvalue()

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/api/prompts', methods=['GET'])
def get_prompts():
    prompts = []
    
    # Single chars: a-z (lowercase) (26)
    for i in range(26):
        char = chr(97 + i)
        prompts.append({
            'text': char,
            'type': 'single_lower',
            'id': f'single_lower_{char}'
        })
    
    # Single chars: A-Z (uppercase) (26)
    for i in range(26):
        char = chr(65 + i)
        prompts.append({
            'text': char,
            'type': 'single_upper',
            'id': f'single_upper_{char}'
        })
    
    # Double chars: aa-zz (676)
    for i in range(26):
        for j in range(26):
            text = chr(97 + i) + chr(97 + j)
            prompts.append({
                'text': text,
                'type': 'double',
                'id': f'double_{text}'
            })
    
    # Triple chars: sample 200 combinations
    random.seed(42)
    triple_samples = []
    for _ in range(200):
        text = ''.join(chr(97 + random.randint(0, 25)) for _ in range(3))
        triple_samples.append({
            'text': text,
            'type': 'triple',
            'id': f'triple_{text}'
        })
    prompts.extend(triple_samples)
    
    # Load word lists
    common_words, proper_nouns = load_wordlist()
    
    # Common words - lowercase (e.g., 250 words)
    for word in common_words:
        prompts.append({
            'text': word.lower(),
            'type': 'words_lowercase',
            'id': f'word_lower_{word.lower()}'
        })
    
    # Common words - capitalized (e.g., 250 words)
    for word in common_words:
        capitalized = word.capitalize()
        prompts.append({
            'text': capitalized,
            'type': 'words_capitalized',
            'id': f'word_cap_{capitalized}'
        })
    
    # Proper nouns (countries, cities, names, etc.)
    for noun in proper_nouns:
        prompts.append({
            'text': noun,
            'type': 'proper_nouns',
            'id': f'proper_{noun.replace(" ", "_")}'
        })
    
    # Get current index from metadata
    metadata = load_metadata()
    
    return jsonify({
        'prompts': prompts,
        'total': len(prompts),
        'current_index': metadata.get('current_index', 0)
    })

@app.route('/api/save', methods=['POST'])
def save_sample():
    try:
        data = request.json
        text = data['text']
        sample_type = data['type']
        image_data = data['image']
        current_index = data.get('current_index', 0)
        
        # Decode base64 image
        image_bytes = base64.b64decode(image_data.split(',')[1])
        
        # Auto-crop the image
        cropped_image_bytes = auto_crop_image(image_bytes, padding=20)
        
        # Create safe filename - use the actual character/text
        safe_text = text.replace(' ', '_').replace('/', '-')
        filename = f'{safe_text}.png'
        
        # Determine save directory in 'set' folder
        subdir = os.path.join(DATA_DIR, sample_type)
        
        # Save cropped image (overwrites if exists)
        filepath = os.path.join(subdir, filename)
        with open(filepath, 'wb') as f:
            f.write(cropped_image_bytes)
        
        # Update metadata
        metadata = load_metadata()
        
        # Check if this is a new sample (use type + text as key)
        sample_key = f"{sample_type}_{text}"
        is_new = sample_key not in metadata['samples']
        
        if is_new:
            metadata['total_saved'] = metadata.get('total_saved', 0) + 1
        
        # Store sample info
        metadata['samples'][sample_key] = {
            'text': text,
            'filename': filename,
            'type': sample_type,
            'path': os.path.join(sample_type, filename)
        }
        
        # Save current index to resume from
        metadata['current_index'] = current_index
        
        save_metadata(metadata)
        
        return jsonify({
            'success': True,
            'filename': filename,
            'total_saved': metadata['total_saved'],
            'is_new': is_new
        })
    
    except Exception as e:
        import traceback
        print(f"Error saving: {str(e)}")
        print(traceback.format_exc())
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500

@app.route('/api/stats', methods=['GET'])
def get_stats():
    metadata = load_metadata()
    return jsonify({
        'total_saved': metadata.get('total_saved', 0),
        'unique_samples': len(metadata.get('samples', {})),
        'current_index': metadata.get('current_index', 0)
    })

@app.route('/api/export', methods=['GET'])
def export_data():
    try:
        memory_file = io.BytesIO()
        
        with zipfile.ZipFile(memory_file, 'w', zipfile.ZIP_DEFLATED) as zf:
            for root, dirs, files in os.walk(DATA_DIR):
                for file in files:
                    if file.endswith('.png') or file.endswith('.json'):
                        file_path = os.path.join(root, file)
                        arcname = os.path.relpath(file_path, DATA_DIR)
                        zf.write(file_path, arcname)
        
        memory_file.seek(0)
        timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
        
        return send_file(
            memory_file,
            mimetype='application/zip',
            as_attachment=True,
            download_name=f'handwriting_data_{timestamp}.zip'
        )
    
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500

if __name__ == '__main__':
    import socket
    
    hostname = socket.gethostname()
    local_ip = socket.gethostbyname(hostname)
    
    print("\n" + "="*60)
    print("🖊️  Handwriting Data Collection Server")
    print("="*60)
    print(f"\n📱 On your iPad, open Safari and go to:")
    print(f"\n   http://{local_ip}:5001")
    print(f"\n   or")
    print(f"\n   http://localhost:5001  (if testing on Mac)")
    print("\n✂️  Auto-cropping enabled - images will be trimmed and resized")
    print("\n" + "="*60 + "\n")
    
    app.run(host='0.0.0.0', port=5001, debug=True)