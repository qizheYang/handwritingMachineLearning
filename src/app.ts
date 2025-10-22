// Type definitions
interface Prompt {
    text: string;
    type: 'single_lower' | 'single_upper' | 'double' | 'triple' | 'words_lowercase' | 'words_capitalized' | 'proper_nouns';
    id: string;
}

interface SaveResponse {
    success: boolean;
    filename?: string;
    total_saved?: number;
    is_new?: boolean;
    error?: string;
}

interface StatsResponse {
    total_saved: number;
    unique_samples: number;
    current_index: number;
}

interface PromptsResponse {
    prompts: Prompt[];
    total: number;
    current_index: number;
}

// Canvas and drawing state
let canvas: HTMLCanvasElement;
let ctx: CanvasRenderingContext2D;
let isDrawing: boolean = false;
let lastX: number = 0;
let lastY: number = 0;

// App state
let prompts: Prompt[] = [];
let currentIndex: number = 0;
let totalSaved: number = 0;

// Initialize app
document.addEventListener('DOMContentLoaded', async () => {
    canvas = document.getElementById('canvas') as HTMLCanvasElement;
    const context = canvas.getContext('2d');
    
    if (!context) {
        alert('Canvas not supported');
        return;
    }
    
    ctx = context;
    
    setupCanvas();
    setupEventListeners();
    await loadPrompts();
    await loadStats();
    displayCurrentPrompt();
});

function setupCanvas(): void {
    const containerWidth = window.innerWidth * 0.85;
    const containerHeight = window.innerHeight * 0.55;
    
    canvas.width = Math.min(containerWidth, 1200);
    canvas.height = Math.min(containerHeight, 600);
    
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.imageSmoothingEnabled = true;
}

function setupEventListeners(): void {
    // Mouse events
    canvas.addEventListener('mousedown', startDrawing);
    canvas.addEventListener('mousemove', draw);
    canvas.addEventListener('mouseup', stopDrawing);
    canvas.addEventListener('mouseout', stopDrawing);
    
    // Touch events
    canvas.addEventListener('touchstart', handleTouchStart, { passive: false });
    canvas.addEventListener('touchmove', handleTouchMove, { passive: false });
    canvas.addEventListener('touchend', stopDrawing);
    
    // Button events
    getElement('clearBtn').addEventListener('click', clearCanvas);
    getElement('rewriteBtn').addEventListener('click', rewrite);
    getElement('saveBtn').addEventListener('click', saveAndNext);
    getElement('exportBtn').addEventListener('click', exportData);
    getElement('prevBtn').addEventListener('click', goToPrevious);
    getElement('nextBtn').addEventListener('click', goToNext);
}

function getElement(id: string): HTMLElement {
    const element = document.getElementById(id);
    if (!element) throw new Error(`Element with id ${id} not found`);
    return element;
}

// Drawing functions
function startDrawing(e: MouseEvent): void {
    isDrawing = true;
    const pos = getMousePos(e);
    lastX = pos.x;
    lastY = pos.y;
}

function draw(e: MouseEvent): void {
    if (!isDrawing) return;
    
    const pos = getMousePos(e);
    
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
    
    lastX = pos.x;
    lastY = pos.y;
}

function stopDrawing(): void {
    isDrawing = false;
}

function handleTouchStart(e: TouchEvent): void {
    e.preventDefault();
    const touch = e.touches[0];
    const mouseEvent = new MouseEvent('mousedown', {
        clientX: touch.clientX,
        clientY: touch.clientY
    });
    canvas.dispatchEvent(mouseEvent);
}

function handleTouchMove(e: TouchEvent): void {
    e.preventDefault();
    if (!isDrawing) return;
    
    const touch = e.touches[0];
    const mouseEvent = new MouseEvent('mousemove', {
        clientX: touch.clientX,
        clientY: touch.clientY
    });
    canvas.dispatchEvent(mouseEvent);
}

interface Position {
    x: number;
    y: number;
}

function getMousePos(e: MouseEvent): Position {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    
    return {
        x: (e.clientX - rect.left) * scaleX,
        y: (e.clientY - rect.top) * scaleY
    };
}

function clearCanvas(): void {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
}

// Prompt management
async function loadPrompts(): Promise<void> {
    try {
        const response = await fetch('/api/prompts');
        const data: PromptsResponse = await response.json();
        prompts = data.prompts;
        currentIndex = data.current_index || 0;
        console.log(`Loaded ${prompts.length} prompts, resuming from index ${currentIndex}`);
    } catch (error) {
        console.error('Error loading prompts:', error);
        alert('Failed to load prompts. Please refresh the page.');
    }
}

async function loadStats(): Promise<void> {
    try {
        const response = await fetch('/api/stats');
        const data: StatsResponse = await response.json();
        totalSaved = data.total_saved;
        updateStatsDisplay();
    } catch (error) {
        console.error('Error loading stats:', error);
    }
}

function displayCurrentPrompt(): void {
    if (prompts.length === 0) return;
    
    const prompt = prompts[currentIndex];
    getElement('promptText').textContent = prompt.text;
    
    const typeLabel: Record<string, string> = {
        'single_lower': 'Lowercase letter',
        'single_upper': 'Uppercase letter',
        'double': 'Double character',
        'triple': 'Triple character',
        'words_lowercase': 'Word (lowercase)',
        'words_capitalized': 'Word (Capitalized)',
        'proper_nouns': 'Proper noun'
    };
    
    getElement('progressInfo').textContent = 
        `${typeLabel[prompt.type] || 'Unknown'} • ${currentIndex + 1} of ${prompts.length}`;
    
    updateStatsDisplay();
    
    (getElement('prevBtn') as HTMLButtonElement).disabled = currentIndex === 0;
    (getElement('nextBtn') as HTMLButtonElement).disabled = currentIndex === prompts.length - 1;
}

function updateStatsDisplay(): void {
    getElement('savedCount').textContent = totalSaved.toString();
    getElement('progress').textContent = `${currentIndex + 1}/${prompts.length}`;
}

// Actions
function rewrite(): void {
    clearCanvas();
}

async function saveAndNext(): Promise<void> {
    await saveCurrent();
    goToNext();
}

async function saveCurrent(): Promise<void> {
    const imageData = canvas.toDataURL('image/png');
    
    if (isCanvasBlank()) {
        alert('Please draw something before saving!');
        return;
    }
    
    const prompt = prompts[currentIndex];
    
    try {
        const response = await fetch('/api/save', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                text: prompt.text,
                type: prompt.type,
                image: imageData,
                current_index: currentIndex
            })
        });
        
        const data: SaveResponse = await response.json();
        
        if (data.success && data.total_saved !== undefined) {
            totalSaved = data.total_saved;
            updateStatsDisplay();
            
            const action = data.is_new ? 'Saved' : 'Updated';
            console.log(`${action}: ${prompt.text}`);
            
            const saveBtn = getElement('saveBtn') as HTMLButtonElement;
            const originalText = saveBtn.textContent;
            saveBtn.textContent = `✓ ${action}!`;
            saveBtn.style.background = '#20c997';
            
            setTimeout(() => {
                if (originalText) saveBtn.textContent = originalText;
                saveBtn.style.background = '#51cf66';
            }, 1000);
        } else {
            alert('Failed to save: ' + (data.error || 'Unknown error'));
        }
    } catch (error) {
        console.error('Error saving:', error);
        alert('Failed to save. Please try again.');
    }
}

function isCanvasBlank(): boolean {
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = imageData.data;
    
    for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] !== 0) {
            return false;
        }
    }
    return true;
}

function goToPrevious(): void {
    if (currentIndex > 0) {
        currentIndex--;
        clearCanvas();
        displayCurrentPrompt();
    }
}

function goToNext(): void {
    if (currentIndex < prompts.length - 1) {
        currentIndex++;
        clearCanvas();
        displayCurrentPrompt();
    }
}

async function exportData(): Promise<void> {
    if (!confirm('Export all collected data as a ZIP file?')) return;
    
    try {
        const response = await fetch('/api/export');
        const blob = await response.blob();
        
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `handwriting_data_${new Date().toISOString().slice(0,10)}.zip`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
        
        alert('Data exported successfully!');
    } catch (error) {
        console.error('Error exporting:', error);
        alert('Failed to export data. Please try again.');
    }
}

// Keyboard shortcuts
document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') {
        goToNext();
    } else if (e.key === 'ArrowLeft') {
        goToPrevious();
    } else if (e.key === 'c' || e.key === 'C') {
        clearCanvas();
    } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        saveAndNext();
    }
});