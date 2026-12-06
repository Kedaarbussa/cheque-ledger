import React, { useState, useMemo, useEffect } from 'react';
import { AlertCircle, IndianRupee, ArrowRightLeft, Plus, Edit2, Trash2, Calendar, CheckCircle2, Search, Filter, Pencil, ChevronDown, ChevronUp, Bell, LogOut, Download, Upload, X, Save } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { signInWithPopup, signOut, onAuthStateChanged } from 'firebase/auth';
import { auth, googleProvider } from './firebase';
import { loadTesseract, preprocessImageForOcr, parseTableOcrText, parseExcelClipboardText, parseHtmlTableClipboard } from './utils/chequeOcr';
import './App.css';

function App() {
    const [transactions, setTransactions] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [user, setUser] = useState(null);
    const [isAuthLoading, setIsAuthLoading] = useState(true);

    // Watch Authentication State
    useEffect(() => {
        const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
            setUser(currentUser);
            setIsAuthLoading(false);
        });
        return () => unsubscribe();
    }, []);

    // Initial Load - Fetch from API only if User exists
    useEffect(() => {
        if (!user) return;

        setIsLoading(true);
        const fetchTransactions = async () => {
            try {
                const response = await fetch(`/api/transactions?userId=${user.uid}`);
                if (response.ok) {
                    const data = await response.json();
                    setTransactions(data);
                } else {
                    console.error("Failed to fetch transactions:", response.statusText);
                }
            } catch (error) {
                console.error("Failed to fetch transactions:", error);
            } finally {
                setIsLoading(false);
            }
        };
        fetchTransactions();
    }, [user]);

    const [showAddForm, setShowAddForm] = useState(false);
    const [activeTab, setActiveTab] = useState('all'); // 'all', 'deposits', 'active-cheques', 'completed-cheques', 'summary'
    const [searchTerm, setSearchTerm] = useState('');
    const [dateFilter, setDateFilter] = useState('all'); // 'all', 'this-month', 'next-month'
    const [editTxnId, setEditTxnId] = useState(null);
    const [sortConfig, setSortConfig] = useState({ key: 'date', direction: 'asc' });
    const [expandedAlertDates, setExpandedAlertDates] = useState({});
    
    // Pagination State
    const [currentPage, setCurrentPage] = useState(1);
    const itemsPerPage = 20;

    // Bulk Screenshot Import States
    const [showImportModal, setShowImportModal] = useState(false);
    const [importPreviewUrl, setImportPreviewUrl] = useState(null);
    const [isImportScanning, setIsImportScanning] = useState(false);
    const [isImportSaving, setIsImportSaving] = useState(false);
    const [importError, setImportError] = useState(null);
    const [importYear, setImportYear] = useState(() => new Date().getFullYear());
    const [importRows, setImportRows] = useState([]);
    const [importDragActive, setImportDragActive] = useState(false);
    const [importSource, setImportSource] = useState(null);
    const [excelPasteText, setExcelPasteText] = useState('');

    // Lock body scroll when any modal is open
    useEffect(() => {
        document.body.style.overflow = (showAddForm || showImportModal) ? 'hidden' : '';
        return () => {
            document.body.style.overflow = '';
        };
    }, [showAddForm, showImportModal]);

    // Cleanup preview image URL on unmount or replacement
    useEffect(() => {
        return () => {
            if (importPreviewUrl) {
                URL.revokeObjectURL(importPreviewUrl);
            }
        };
    }, [importPreviewUrl]);

    const existingChequeNos = useMemo(() => {
        const set = new Set();
        transactions.forEach((t) => {
            if (t.chequeNo) set.add(t.chequeNo.trim());
        });
        return set;
    }, [transactions]);

    const handleTabChange = (tab) => {
        setActiveTab(tab);
        if (tab === 'active-cheques') {
            setSortConfig({ key: 'chequeNo', direction: 'asc' });
        } else {
            setSortConfig({ key: 'date', direction: 'asc' });
        }
    };

    const toggleAlertDate = (dateKey) => {
        setExpandedAlertDates(prev => ({
            ...prev,
            [dateKey]: !prev[dateKey]
        }));
    };

    // Helper to get local date string (YYYY-MM-DD)
    const getLocalDateString = () => {
        const today = new Date();
        const year = today.getFullYear();
        const month = String(today.getMonth() + 1).padStart(2, '0');
        const day = String(today.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };

    // Form State
    const [newCheque, setNewCheque] = useState({
        type: 'withdrawal',
        date: getLocalDateString(),
        chequeNo: '',
        payee: '',
        amount: '',
        status: 'pending'
    });

    const formatCurrency = (amount) => {
        return new Intl.NumberFormat('en-IN', {
            style: 'currency',
            currency: 'INR',
            maximumFractionDigits: 0,
        }).format(amount);
    };

    const openImportModal = () => {
        setImportYear(new Date().getFullYear());
        setImportRows([]);
        setImportError(null);
        setImportPreviewUrl(null);
        setImportSource(null);
        setExcelPasteText('');
        setShowImportModal(true);
    };

    const closeImportModal = () => {
        setShowImportModal(false);
        setImportPreviewUrl(null);
        setImportRows([]);
        setImportError(null);
        setImportSource(null);
        setExcelPasteText('');
        setIsImportScanning(false);
        setIsImportSaving(false);
    };

    const applyParsedImportRows = (parsed, sourceLabel) => {
        if (parsed.length === 0) {
            setImportError(
                sourceLabel === 'excel'
                    ? 'Could not find valid rows in the pasted Excel data. Make sure each row has at least a date/cheque no/payee and an amount.'
                    : 'No table rows could be detected automatically. You can paste directly from Excel or add rows manually below.'
            );
            return;
        }

        const seenInBatch = new Set();
        const rowsWithMeta = parsed.map((row, index) => {
            const cleanNo = (row.chequeNo || '').trim();
            const isDup = Boolean(cleanNo && (existingChequeNos.has(cleanNo) || seenInBatch.has(cleanNo)));
            if (cleanNo) seenInBatch.add(cleanNo);
            return {
                tempId: `${Date.now()}-${index}`,
                selected: !isDup,
                isDuplicate: isDup,
                date: row.date,
                chequeNo: cleanNo,
                payee: row.payee,
                amount: row.amount
            };
        });

        setImportError(null);
        setImportSource(sourceLabel);
        setImportRows(rowsWithMeta);
    };

    const handleExcelTextChange = (textValue) => {
        setExcelPasteText(textValue);
        if (!textValue.trim()) return;
        setImportPreviewUrl(null);
        const parsed = parseExcelClipboardText(textValue, importYear);
        applyParsedImportRows(parsed, 'excel');
    };

    const processImportScreenshot = async (file) => {
        if (!file || !file.type.startsWith('image/')) return;

        const previewUrl = URL.createObjectURL(file);
        setImportPreviewUrl(previewUrl);
        setExcelPasteText('');
        setIsImportScanning(true);
        setImportError(null);
        setImportRows([]);
        setImportSource('screenshot');

        try {
            const [preprocessedBlob, Tesseract] = await Promise.all([
                preprocessImageForOcr(file),
                loadTesseract()
            ]);
            const { data: { text } } = await Tesseract.recognize(preprocessedBlob, 'eng');
            const parsed = parseTableOcrText(text, importYear);
            applyParsedImportRows(parsed, 'screenshot');
        } catch (err) {
            console.error('Screenshot OCR failed:', err);
            setImportError('Failed to scan the screenshot. Please check your internet connection (needed once for OCR) or paste directly from Excel.');
        } finally {
            setIsImportScanning(false);
        }
    };

    const handleImportPaste = (e) => {
        // Don't hijack normal typing/pasting inside preview table inputs or year input
        const targetTag = e.target?.tagName?.toLowerCase();
        if (targetTag === 'input' && e.target.closest('.import-preview-section')) {
            return;
        }

        const clipboard = e.clipboardData;
        if (!clipboard) return;

        // Check Excel / spreadsheet text & HTML BEFORE image (Windows Excel puts both text and an image bitmap on clipboard!)
        const plainText = clipboard.getData('text/plain') || '';
        const htmlText = clipboard.getData('text/html') || '';

        if (plainText.includes('\t') || (plainText.trim().includes('\n') && /\d/.test(plainText))) {
            e.preventDefault();
            setImportPreviewUrl(null);
            setExcelPasteText(plainText);
            const parsed = parseExcelClipboardText(plainText, importYear);
            applyParsedImportRows(parsed, 'excel');
            return;
        }

        if (htmlText && /<tr[\s>]/i.test(htmlText)) {
            const htmlParsed = parseHtmlTableClipboard(htmlText, importYear);
            if (htmlParsed.length > 0) {
                e.preventDefault();
                setImportPreviewUrl(null);
                setExcelPasteText(plainText);
                applyParsedImportRows(htmlParsed, 'excel');
                return;
            }
        }

        const items = clipboard.items;
        if (!items) return;
        for (let i = 0; i < items.length; i++) {
            if (items[i].type.indexOf('image') !== -1) {
                const file = items[i].getAsFile();
                if (file) {
                    e.preventDefault();
                    processImportScreenshot(file);
                }
                break;
            }
        }
    };

    const handleImportDrop = (e) => {
        e.preventDefault();
        setImportDragActive(false);
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            processImportScreenshot(e.dataTransfer.files[0]);
        }
    };

    const handleImportFileChange = (e) => {
        if (e.target.files && e.target.files[0]) {
            processImportScreenshot(e.target.files[0]);
            e.target.value = '';
        }
    };

    const handleImportYearChange = (newYearValue) => {
        const parsedYear = parseInt(newYearValue, 10);
        if (!Number.isFinite(parsedYear) || parsedYear < 2000 || parsedYear > 2100) return;
        setImportYear(parsedYear);
        setImportRows((prev) =>
            prev.map((row) => {
                if (/^\d{4}-\d{2}-\d{2}$/.test(row.date)) {
                    return { ...row, date: `${parsedYear}${row.date.slice(4)}` };
                }
                return row;
            })
        );
    };

    const updateImportRow = (tempId, field, value) => {
        setImportRows((prev) =>
            prev.map((row) => {
                if (row.tempId !== tempId) return row;
                const updated = { ...row, [field]: value };
                if (field === 'chequeNo') {
                    const cleanNo = value.trim();
                    updated.isDuplicate = Boolean(cleanNo && existingChequeNos.has(cleanNo));
                }
                return updated;
            })
        );
    };

    const addBlankImportRow = () => {
        setImportRows((prev) => [
            ...prev,
            {
                tempId: `${Date.now()}-${Math.random()}`,
                selected: true,
                isDuplicate: false,
                date: `${importYear}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`,
                chequeNo: '',
                payee: '',
                amount: ''
            }
        ]);
    };

    const removeImportRow = (tempId) => {
        setImportRows((prev) => prev.filter((row) => row.tempId !== tempId));
    };

    const toggleAllImportRows = (checked) => {
        setImportRows((prev) => prev.map((row) => ({ ...row, selected: checked })));
    };

    const handleConfirmBulkImport = async () => {
        const validSelected = importRows.filter(
            (r) => r.selected && r.date && r.payee.trim() && parseFloat(r.amount) > 0
        );
        if (validSelected.length === 0) return;

        setIsImportSaving(true);
        setImportError(null);

        const payload = validSelected.map((r) => ({
            type: 'withdrawal',
            status: 'pending',
            date: r.date,
            chequeNo: r.chequeNo.trim(),
            payee: r.payee.trim(),
            amount: parseFloat(r.amount),
            userId: user.uid,
            userEmail: user.email
        }));

        try {
            const resp = await fetch('/api/transactions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (resp.ok) {
                const savedItems = await resp.json();
                const itemsArray = Array.isArray(savedItems) ? savedItems : [savedItems];
                setTransactions((prev) => [...prev, ...itemsArray]);
                closeImportModal();
            } else {
                setImportError('Failed to save imported cheques. Please try again.');
            }
        } catch (err) {
            console.error('Bulk import failed:', err);
            setImportError('Network error while saving cheques. Please try again.');
        } finally {
            setIsImportSaving(false);
        }
    };

    const handleAddCheque = async (e) => {
        e.preventDefault();
        if (!newCheque.date || !newCheque.payee || !newCheque.amount) return;

        const txnData = {
            ...newCheque,
            amount: parseFloat(newCheque.amount),
            userId: user.uid,
            userEmail: user.email
        };

        try {
            if (editTxnId) {
                // Update via API
                const resp = await fetch(`/api/transactions`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id: editTxnId, ...txnData })
                });
                if (resp.ok) {
                    setTransactions(transactions.map(txn =>
                        txn.id === editTxnId ? { ...txn, ...txnData } : txn
                    ));
                } else {
                    console.error("Failed to update transaction:", resp.statusText);
                }
            } else {
                // Add new via API
                const resp = await fetch('/api/transactions', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(txnData)
                });
                if (resp.ok) {
                    const savedTxn = await resp.json();
                    setTransactions(prev => [...prev, savedTxn]);
                } else {
                    console.error("Failed to add transaction:", resp.statusText);
                }
            }
        } catch (error) {
            console.error("Failed to save transaction:", error);
        }

        closeForm();
    };

    const closeForm = () => {
        setNewCheque({
            type: 'withdrawal',
            date: getLocalDateString(),
            chequeNo: '',
            payee: '',
            amount: '',
            status: 'pending'
        });
        setEditTxnId(null);
        setShowAddForm(false);
    };

    const handleEditTransaction = (txn) => {
        setNewCheque({
            type: txn.type,
            date: txn.date,
            chequeNo: txn.chequeNo || '',
            payee: txn.payee,
            amount: txn.amount.toString(),
            status: txn.status || 'pending'
        });
        setEditTxnId(txn.id);
        setShowAddForm(true);
    };

    const handleToggleStatus = async (txn) => {
        const newStatus = txn.status === 'cleared' ? 'pending' : 'cleared';
        // Add clearedAt timestamp logic
        const clearedAt = newStatus === 'cleared' ? new Date().toISOString() : null;
        try {
            const resp = await fetch(`/api/transactions`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                // Include clearedAt in DB update
                body: JSON.stringify({ id: txn.id, userId: user.uid, status: newStatus, clearedAt }) 
            });
            if (resp.ok) {
                setTransactions(transactions.map(t =>
                    t.id === txn.id ? { ...t, status: newStatus, clearedAt } : t
                ));
            } else {
                console.error("Failed to update status:", resp.statusText);
            }
        } catch (error) {
            console.error("Failed to update status:", error);
        }
    };

    const handleDeleteTransaction = async (id) => {
        if (window.confirm('Are you sure you want to delete this transaction?')) {
            try {
                const resp = await fetch(`/api/transactions?id=${id}&userId=${user.uid}`, {
                    method: 'DELETE'
                });
                if (resp.ok) {
                    setTransactions(transactions.filter(txn => txn.id !== id));
                } else {
                    console.error("Failed to delete transaction:", resp.statusText);
                }
            } catch (error) {
                console.error("Failed to delete transaction:", error);
            }
        }
    };

    const { ledgerRows, totalWithdrawals, totalDeposits, totalRequiredDeposits, finalBalance, clearedAccountBalance, availableBalanceToday, requiredDepositsToday, requiredDepositsTomorrow, overdueDeposits, upcomingNeeds, monthlyData } = useMemo(() => {
        const startBalance = 0;

        // Sort transactions chronologically, putting deposits before withdrawals on the same day
        const sorted = [...transactions].sort((a, b) => {
            const dateDiff = new Date(a.date) - new Date(b.date);
            if (dateDiff === 0) {
                // If they fall on exactly the same date, prioritize deposits to avoid temporary negative balances
                if ((a.type === 'deposit' || a.type === 'system-deposit') && b.type === 'withdrawal') return -1;
                if (a.type === 'withdrawal' && (b.type === 'deposit' || b.type === 'system-deposit')) return 1;
            }
            return dateDiff;
        });

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        let mathTotalWithdrawals = 0;
        let mathTotalDeposits = 0;
        let mathTodayWithdrawals = 0;
        let mathTodayDeposits = 0;
        let mathTomorrowWithdrawals = 0;
        let mathTomorrowDeposits = 0;
        
        let mathClearedBalance = startBalance;
        
        const monthlyStats = {};
        const rows = [];
        let runningBalance = startBalance;

        // Pass 1: True Running Balances and Math Totals
        sorted.forEach((txn) => {
            const txnDate = new Date(txn.date);
            txnDate.setHours(0, 0, 0, 0);
            
            const tomorrow = new Date(today);
            tomorrow.setDate(tomorrow.getDate() + 1);
            
            const isImpactfulToday = today >= txnDate;
            const isImpactfulTomorrow = tomorrow >= txnDate;

            if (txn.type === 'withdrawal') {
                mathTotalWithdrawals += txn.amount;
                runningBalance -= txn.amount;
                if (isImpactfulToday) mathTodayWithdrawals += txn.amount;
                if (isImpactfulTomorrow) mathTomorrowWithdrawals += txn.amount;
                
                if (txn.status === 'cleared') {
                    mathClearedBalance -= txn.amount;
                }
            } else if (txn.type === 'deposit' || txn.type === 'system-deposit') {
                mathTotalDeposits += txn.amount;
                runningBalance += txn.amount;
                if (isImpactfulToday) mathTodayDeposits += txn.amount;
                if (isImpactfulTomorrow) mathTomorrowDeposits += txn.amount;
                
                mathClearedBalance += txn.amount;
            }

            rows.push({
                ...txn,
                runningBalance: runningBalance
            });

            // Aggregate charts
            if (txn.type === 'withdrawal' || txn.type === 'deposit') {
                const monthKey = txnDate.toLocaleString('default', { month: 'short', year: 'numeric' });
                if (!monthlyStats[monthKey]) {
                    monthlyStats[monthKey] = { name: monthKey, Deposits: 0, Withdrawals: 0 };
                }
                if (txn.type === 'withdrawal') {
                    monthlyStats[monthKey].Withdrawals += txn.amount;
                } else {
                    monthlyStats[monthKey].Deposits += txn.amount;
                }
            }
        });

        const mathFinalBalance = startBalance + mathTotalDeposits - mathTotalWithdrawals;
        const mathTodayBalance = startBalance + mathTodayDeposits - mathTodayWithdrawals;
        const mathTomorrowBalance = startBalance + mathTomorrowDeposits - mathTomorrowWithdrawals;

        // Pass 2: FIFO Unpaid Cheques Calculation for Alerts
        let remainingShortfall = mathFinalBalance < 0 ? Math.abs(mathFinalBalance) : 0;
        const unpaidAlerts = [];
        
        if (remainingShortfall > 0) {
            for (let i = sorted.length - 1; i >= 0; i--) {
                const txn = sorted[i];
                if (txn.type === 'withdrawal' && remainingShortfall > 0) {
                    const unpaidAmountForThisCheque = Math.min(txn.amount, remainingShortfall);
                    
                    const chequeDate = new Date(txn.date);
                    chequeDate.setHours(0,0,0,0);
                    const daysUntilDue = Math.ceil((chequeDate - today) / (1000 * 60 * 60 * 24));
                    
                    unpaidAlerts.unshift({
                        amount: unpaidAmountForThisCheque,
                        dueDate: txn.date,
                        payee: txn.payee,
                        daysLeft: daysUntilDue,
                        isOverdue: daysUntilDue < 0
                    });
                    
                    remainingShortfall -= unpaidAmountForThisCheque;
                }
            }
        }

        // Calculate Overdue and Tomorrow Totals directly from the alerts
        const overdueTotal = unpaidAlerts.reduce((sum, alert) => alert.isOverdue ? sum + alert.amount : sum, 0);
        const tomorrowTotal = unpaidAlerts.reduce((sum, alert) => alert.daysLeft === 1 ? sum + alert.amount : sum, 0);

        // Group Unpaid Alerts by Date
        const groupedAlerts = {};
        unpaidAlerts.forEach(alert => {
            if (!groupedAlerts[alert.dueDate]) {
                groupedAlerts[alert.dueDate] = {
                    date: alert.dueDate,
                    totalAmount: 0,
                    daysLeft: alert.daysLeft,
                    isOverdue: alert.isOverdue,
                    cheques: []
                };
            }
            groupedAlerts[alert.dueDate].totalAmount += alert.amount;
            groupedAlerts[alert.dueDate].cheques.push(alert);
        });

        // Sort inside groups by largest amount first
        Object.values(groupedAlerts).forEach(group => {
            group.cheques.sort((a,b) => b.amount - a.amount);
        });

        const sortedGroupedAlerts = Object.values(groupedAlerts).sort((a,b) => new Date(a.date) - new Date(b.date));

        return {
            ledgerRows: rows,
            totalWithdrawals: mathTotalWithdrawals,
            totalDeposits: mathTotalDeposits,
            totalRequiredDeposits: mathFinalBalance < 0 ? Math.abs(mathFinalBalance) : 0,
            finalBalance: mathFinalBalance,
            clearedAccountBalance: mathClearedBalance,
            availableBalanceToday: mathTodayBalance > 0 ? mathTodayBalance : 0,
            requiredDepositsToday: mathTodayBalance < 0 ? Math.abs(mathTodayBalance) : 0,
            requiredDepositsTomorrow: tomorrowTotal,
            overdueDeposits: overdueTotal,
            upcomingNeeds: sortedGroupedAlerts,
            monthlyData: Object.values(monthlyStats)
        };
    }, [transactions]);

    const handleSort = (key) => {
        let direction = 'asc';
        if (sortConfig.key === key && sortConfig.direction === 'asc') {
            direction = 'desc';
        }
        setSortConfig({ key, direction });
    };

    const getSortIcon = (key) => {
        if (sortConfig.key !== key) return null;
        return sortConfig.direction === 'asc' ? <ChevronUp size={14} className="sort-icon" /> : <ChevronDown size={14} className="sort-icon" />;
    };

    const sortedRowOutput = useMemo(() => {
        let sortableRows = [...ledgerRows];

        sortableRows.sort((a, b) => {
            if (sortConfig.key === 'date') {
                return sortConfig.direction === 'asc'
                    ? new Date(a.date) - new Date(b.date)
                    : new Date(b.date) - new Date(a.date);
            }
            if (sortConfig.key === 'amount') {
                // For amount, we sort by absolute amount magnitude
                return sortConfig.direction === 'asc'
                    ? a.amount - b.amount
                    : b.amount - a.amount;
            }
            if (sortConfig.key === 'chequeNo') {
                const valA = (a.chequeNo || '').trim();
                const valB = (b.chequeNo || '').trim();
                if (!valA && !valB) return 0;
                if (!valA) return 1;
                if (!valB) return -1;

                const numA = Number(valA);
                const numB = Number(valB);
                if (!Number.isNaN(numA) && !Number.isNaN(numB)) {
                    return sortConfig.direction === 'asc' ? numA - numB : numB - numA;
                }
                return sortConfig.direction === 'asc'
                    ? valA.localeCompare(valB, undefined, { numeric: true })
                    : valB.localeCompare(valA, undefined, { numeric: true });
            }
            return 0;
        });

        // Apply filters
        return sortableRows.filter(row => {
            // Determine if row is safely archived (cleared > 30 days ago)
            const isArchived = row.type === 'withdrawal' && row.status === 'cleared' && row.clearedAt && (new Date() - new Date(row.clearedAt)) > 1000 * 60 * 60 * 24 * 30;

            // 1. Tab Filtering
            if (activeTab === 'archived' && !isArchived) return false;
            // Hide archived items from all other standard ledger views
            if (activeTab !== 'archived' && activeTab !== 'summary' && isArchived) return false;

            if (activeTab === 'deposits' && row.type !== 'deposit' && row.type !== 'system-deposit') return false;
            if (activeTab === 'active-cheques' && (row.type !== 'withdrawal' || row.status === 'cleared')) return false;
            if (activeTab === 'completed-cheques' && (row.type !== 'withdrawal' || row.status !== 'cleared')) return false;

            // 2. Search filtering
            if (searchTerm) {
                const lowerSearch = searchTerm.toLowerCase();
                const matchPayee = row.payee.toLowerCase().includes(lowerSearch);
                const matchCheque = (row.chequeNo || '').toLowerCase().includes(lowerSearch);
                const matchEntryDate = row.createdAt ? new Date(row.createdAt).toLocaleDateString('en-IN').includes(lowerSearch) : false;
                if (!matchPayee && !matchCheque && !matchEntryDate) return false;
            }

            // 3. Date Filtering
            if (dateFilter !== 'all') {
                const rowDate = new Date(row.date);
                const now = new Date();

                if (dateFilter === 'this-month') {
                    if (rowDate.getMonth() !== now.getMonth() || rowDate.getFullYear() !== now.getFullYear()) return false;
                } else if (dateFilter === 'next-month') {
                    const nextMonthDate = new Date(now.getFullYear(), now.getMonth() + 1, 1);
                    if (rowDate.getMonth() !== nextMonthDate.getMonth() || rowDate.getFullYear() !== nextMonthDate.getFullYear()) return false;
                }
            }

            return true;
        });
    }, [ledgerRows, sortConfig, activeTab, searchTerm, dateFilter]);

    // Calculate Pagination Slice
    const indexOfLastItem = currentPage * itemsPerPage;
    const indexOfFirstItem = indexOfLastItem - itemsPerPage;
    const currentItems = sortedRowOutput.slice(indexOfFirstItem, indexOfLastItem);
    const totalPages = Math.ceil(sortedRowOutput.length / itemsPerPage);

    // Reset pagination when filters change
    useEffect(() => {
        setCurrentPage(1);
    }, [activeTab, searchTerm, dateFilter, sortConfig]);

    if (isAuthLoading) {
        return (
            <div className="app-container" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: 'var(--bg)' }}>
                <div style={{ padding: '2rem', background: '#fff', borderRadius: '1rem', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)' }}>
                    Loading...
                </div>
            </div>
        );
    }

    if (!user) {
        return (
            <div className="app-container login-page">
                <main className="main-content" style={{ maxWidth: '400px', margin: '10vh auto', textAlign: 'center' }}>
                    <div className="login-box" style={{ background: '#fff', padding: '3rem', borderRadius: '1.5rem', boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -2px rgba(0, 0, 0, 0.05)' }}>
                        <div className="logo" style={{ justifyContent: 'center', marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <IndianRupee size={40} className="logo-icon" color="var(--primary)" />
                            <h1 style={{ fontSize: '1.75rem', fontWeight: '700', color: 'var(--text)', margin: 0 }}>ChequeLedger</h1>
                        </div>
                        <p style={{ color: 'var(--text-light)', marginBottom: '2.5rem', lineHeight: '1.6' }}>
                            Securely manage your deposits and cheques. We'll automatically build your required deposit timeline.
                        </p>
                        <button
                            className="btn-save"
                            style={{ width: '100%', justifyContent: 'center', padding: '0.875rem', fontSize: '1.05rem', background: '#4285F4', borderRadius: '0.75rem', fontWeight: '600', transition: 'all 0.2s', border: '1px solid transparent' }}
                            onClick={() => signInWithPopup(auth, googleProvider).catch(err => console.error(err))}
                        >
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ marginRight: '10px' }}>
                                <path d="M23.52 12.2612C23.52 11.4556 23.4545 10.6695 23.3236 9.90381H12V14.3644H18.4691C18.1963 15.8208 17.3782 17.0628 16.1455 17.8927V20.7816H20.0182C22.2873 18.6871 23.52 15.7533 23.52 12.2612Z" fill="white" />
                                <path d="M12 24.0001C15.24 24.0001 17.9564 22.9241 19.9964 21.0583L16.1236 18.1694C15.0218 18.9135 13.6255 19.3444 12 19.3444C8.85818 19.3444 6.19636 17.2285 5.24727 14.3725H1.27636V17.4429C3.26182 21.3917 7.29818 24.0001 12 24.0001Z" fill="white" />
                                <path d="M5.24727 14.3727C5.00727 13.6547 4.86545 12.894 4.86545 12.1136C4.86545 11.3333 5.00727 10.5725 5.24727 9.85455V6.78418H1.27636C0.469091 8.35637 0 10.1802 0 12.1136C0 14.0471 0.469091 15.8709 1.27636 17.4431L5.24727 14.3727Z" fill="white" />
                                <path d="M12 4.88182C13.7673 4.88182 15.3382 5.48727 16.5818 6.64909L20.0836 3.14727C17.9345 1.15636 15.24 0 12 0C7.29818 0 3.26182 2.60836 1.27636 6.55727L5.24727 9.62764C6.19636 6.77164 8.85818 4.88182 12 4.88182Z" fill="white" />
                            </svg>
                            Sign in with Google
                        </button>
                    </div>
                </main>
            </div>
        );
    }

    return (
        <div className="app-container">
            <header className="header">
                <div className="header-content">
                    <div className="logo">
                        <IndianRupee size={32} className="logo-icon" />
                        <h1>ChequeLedger</h1>
                    </div>
                    <div className="header-actions" style={{ display: 'flex', alignItems: 'center', gap: '1.5rem' }}>
                        <div className="user-profile" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                            <img src={user.photoURL || `https://ui-avatars.com/api/?name=${user.displayName || 'User'}&background=random`} alt="Avatar" style={{ width: '36px', height: '36px', borderRadius: '50%', border: '2px solid white', boxShadow: '0 2px 4px rgba(0,0,0,0.1)' }} />
                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                                <span style={{ fontWeight: '600', fontSize: '0.9rem', color: 'var(--text)' }}>{user.displayName || 'User'}</span>
                                <button className="logout-btn" onClick={() => signOut(auth)} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--text-light)', fontSize: '0.8rem', cursor: 'pointer', textAlign: 'left', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    <LogOut size={12} /> Sign out
                                </button>
                            </div>
                        </div>
                        <div style={{ width: '1px', height: '30px', background: '#E2E8F0' }}></div>
                        <button className="import-btn" onClick={openImportModal}>
                            <Upload size={18} />
                            <span>Bulk Import</span>
                        </button>
                        <button className="add-btn" onClick={() => setShowAddForm(true)}>
                            <Plus size={20} />
                            <span>New Transaction</span>
                        </button>
                    </div>
                </div>
            </header>

            <main className="main-content">
                {upcomingNeeds.length > 0 && (
                    <div className="alert-banner">
                        <div className="alert-icon-container">
                            <Bell size={24} className="alert-bell-icon" />
                        </div>
                        <div className="alert-content" style={{ width: '100%' }}>
                            <h3>Upcoming Funding Required!</h3>
                            <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                {upcomingNeeds.map((group, idx) => {
                                    const isExpanded = expandedAlertDates[group.date];
                                    return (
                                        <li key={idx} style={{ background: 'rgba(255,255,255,0.5)', padding: '10px 14px', borderRadius: '8px', border: '1px solid rgba(0,0,0,0.05)' }}>
                                            <div 
                                                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}
                                                onClick={() => toggleAlertDate(group.date)}
                                            >
                                                <div>
                                                    {group.isOverdue && <span className="alert-highlight overdue">OVERDUE • </span>}
                                                    You need to deposit a total of <span className="alert-highlight amount" style={{ fontSize: '1.1em' }}>{formatCurrency(group.totalAmount)}</span> by <strong>{new Date(group.date).toLocaleDateString('en-IN')}</strong> ({group.daysLeft === 0 ? 'Today' : group.daysLeft < 0 ? `${Math.abs(group.daysLeft)} days ago` : `${group.daysLeft} days from now`}).
                                                </div>
                                                <div style={{ color: 'var(--text-light)', display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.85em' }}>
                                                    {group.cheques.length} cheques {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                                </div>
                                            </div>
                                            
                                            {isExpanded && (
                                                <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid rgba(0,0,0,0.05)', marginLeft: '10px' }}>
                                                    <ul style={{ listStyleType: 'disc', paddingLeft: '20px', color: 'var(--text)' }}>
                                                        {group.cheques.map((cheque, cIdx) => (
                                                            <li key={cIdx} style={{ marginBottom: '6px' }}>
                                                                <span className="alert-highlight payee">{cheque.payee}</span> - <span className="alert-highlight amount" style={{ padding: '0 4px', background: 'transparent' }}>{formatCurrency(cheque.amount)}</span>
                                                            </li>
                                                        ))}
                                                    </ul>
                                                </div>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    </div>
                )}

                <section className="dashboard">
                    <div className="stat-card primary">
                        <div className="stat-icon"><IndianRupee /></div>
                        <div className="stat-info">
                            <h3>Available Balance (Today)</h3>
                            <h2 className={availableBalanceToday < 0 ? 'negative' : 'positive'}>
                                {formatCurrency(availableBalanceToday)}
                            </h2>
                        </div>
                    </div>

                    <div className="stat-card primary" style={{ '--primary': '#4285F4' }}>
                        <div className="stat-icon" style={{ background: 'rgba(66, 133, 244, 0.1)', color: '#4285F4' }}><IndianRupee /></div>
                        <div className="stat-info">
                            <h3>Whole Account Balance</h3>
                            <h2 className={clearedAccountBalance < 0 ? 'negative' : 'positive'} style={{ color: '#4285F4' }}>
                                {formatCurrency(clearedAccountBalance)}
                            </h2>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginTop: '4px' }}>Only cleared cheques</div>
                        </div>
                    </div>

                    <div className="stat-card warning">
                        <div className="stat-icon"><ArrowRightLeft /></div>
                        <div className="stat-info">
                            <h3>Total Withdrawals</h3>
                            <h2>{formatCurrency(totalWithdrawals)}</h2>
                        </div>
                    </div>

                    <div className="stat-card primary" style={{ '--primary': 'var(--success)' }}>
                        <div className="stat-icon" style={{ background: 'rgba(16, 185, 129, 0.1)', color: 'var(--success)' }}><Plus /></div>
                        <div className="stat-info">
                            <h3>Total Deposits</h3>
                            <h2>{formatCurrency(totalDeposits)}</h2>
                        </div>
                    </div>

                    <div className="stat-card danger">
                        <div className="stat-icon"><AlertCircle /></div>
                        <div className="stat-info">
                            <h3>Required Deposits (By Today)</h3>
                            <h2>{formatCurrency(requiredDepositsToday)}</h2>
                        </div>
                    </div>

                    <div className="stat-card" style={{ '--primary': '#f59e0b', background: 'rgba(245, 158, 11, 0.02)', borderColor: 'rgba(245, 158, 11, 0.2)' }}>
                        <div className="stat-icon" style={{ background: 'rgba(245, 158, 11, 0.1)', color: '#f59e0b' }}><Calendar /></div>
                        <div className="stat-info">
                            <h3>Required Deposits (Tomorrow)</h3>
                            <h2 style={{ color: 'var(--text-main)' }}>{formatCurrency(requiredDepositsTomorrow)}</h2>
                        </div>
                    </div>

                    <div className="stat-card" style={{ '--primary': '#dc2626', background: 'rgba(220, 38, 38, 0.02)', borderColor: 'rgba(220, 38, 38, 0.2)' }}>
                        <div className="stat-icon" style={{ background: 'rgba(220, 38, 38, 0.1)', color: '#dc2626' }}>
                            <AlertCircle />
                        </div>
                        <div className="stat-info">
                            <h3 style={{ color: overdueDeposits > 0 ? '#dc2626' : 'var(--text-light)' }}>Overdue Deposits</h3>
                            <h2 style={{ color: overdueDeposits > 0 ? '#dc2626' : 'var(--text-main)', fontWeight: overdueDeposits > 0 ? '800' : '600' }}>
                                {formatCurrency(overdueDeposits)}
                            </h2>
                        </div>
                    </div>
                </section>


                <section className="ledger-section">
                    <div className="section-header">
                        <h2>Transaction Ledger</h2>
                        <div className="tabs">
                            <button
                                className={`tab-btn ${activeTab === 'all' ? 'active' : ''}`}
                                onClick={() => handleTabChange('all')}
                            >
                                All
                            </button>
                            <button
                                className={`tab-btn ${activeTab === 'deposits' ? 'active' : ''}`}
                                onClick={() => handleTabChange('deposits')}
                            >
                                Deposits
                            </button>
                            <button
                                className={`tab-btn ${activeTab === 'active-cheques' ? 'active' : ''}`}
                                onClick={() => handleTabChange('active-cheques')}
                            >
                                Active
                            </button>
                            <button
                                className={`tab-btn ${activeTab === 'completed-cheques' ? 'active' : ''}`}
                                onClick={() => handleTabChange('completed-cheques')}
                            >
                                Completed
                            </button>
                            <button
                                className={`tab-btn ${activeTab === 'archived' ? 'active' : ''}`}
                                onClick={() => handleTabChange('archived')}
                            >
                                Archived
                            </button>
                            <button
                                className={`tab-btn ${activeTab === 'summary' ? 'active' : ''}`}
                                onClick={() => handleTabChange('summary')}
                            >
                                Summary
                            </button>
                        </div>
                    </div>

                    {activeTab === 'summary' ? (
                        monthlyData.length > 0 ? (
                            <section className="chart-section" style={{ boxShadow: 'none', border: 'none', padding: '0 0 1.5rem 0' }}>
                                <div className="chart-container">
                                    <ResponsiveContainer width="100%" height={300}>
                                        <BarChart data={monthlyData} margin={{ top: 20, right: 30, left: 20, bottom: 5 }}>
                                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                                            <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#64748B' }} />
                                            <YAxis
                                                axisLine={false}
                                                tickLine={false}
                                                tick={{ fill: '#64748B' }}
                                                tickFormatter={(value) => `₹${value / 1000}k`}
                                            />
                                            <Tooltip
                                                formatter={(value) => formatCurrency(value)}
                                                cursor={{ fill: 'rgba(226, 232, 240, 0.4)' }}
                                                contentStyle={{ borderRadius: '0.75rem', border: '1px solid #E2E8F0', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)' }}
                                            />
                                            <Legend wrapperStyle={{ paddingTop: '20px' }} />
                                            <Bar dataKey="Deposits" fill="#10B981" radius={[4, 4, 0, 0]} maxBarSize={50} />
                                            <Bar dataKey="Withdrawals" fill="#F59E0B" radius={[4, 4, 0, 0]} maxBarSize={50} />
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                            </section>
                        ) : (
                            <div className="empty-state" style={{ padding: '3rem', textAlign: 'center' }}>
                                No transaction data available to generate a summary yet.
                            </div>
                        )
                    ) : (
                        <>
                            <div className="filters-row">
                                <div className="search-box">
                                    <Search size={18} className="search-icon" />
                                    <input
                                        type="text"
                                        placeholder="Search by Payee or Cheque No..."
                                        value={searchTerm}
                                        onChange={(e) => setSearchTerm(e.target.value)}
                                    />
                                </div>
                                <div className="date-filter">
                                    <Filter size={18} className="filter-icon" />
                                    <select
                                        value={dateFilter}
                                        onChange={(e) => setDateFilter(e.target.value)}
                                    >
                                        <option value="all">All Dates</option>
                                        <option value="this-month">This Month</option>
                                        <option value="next-month">Next Month</option>
                                    </select>
                                </div>
                            </div>

                            <div className="table-container">
                                <table className="ledger-table">
                                    <thead>
                                        <tr>
                                            <th>S.No.</th>
                                            <th className="sortable-header" onClick={() => handleSort('date')}>
                                                Date {getSortIcon('date')}
                                            </th>
                                            <th>Entry Date</th>
                                            <th className="sortable-header" onClick={() => handleSort('chequeNo')}>
                                                Cheque No {getSortIcon('chequeNo')}
                                            </th>
                                            <th>Payee</th>
                                            <th className="amount-col sortable-header" onClick={() => handleSort('amount')}>
                                                <div className="sortable-content justify-end">
                                                    {getSortIcon('amount')} Amount
                                                </div>
                                            </th>
                                            <th className="balance-col">Running Balance</th>
                                            <th>Status</th>
                                            <th className="action-col"></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {isLoading ? (
                                            <tr>
                                                <td colSpan="9" className="empty-state" style={{ padding: '3rem' }}>
                                                    Loading transactions from database...
                                                </td>
                                            </tr>
                                        ) : (
                                            <>
                                                {activeTab === 'all' && searchTerm === '' && dateFilter === 'all' && sortConfig.key === 'date' && sortConfig.direction === 'asc' && (
                                                    <tr className="initial-row">
                                                        <td>-</td>
                                                        <td>-</td>
                                                        <td>-</td>
                                                        <td>-</td>
                                                        <td>Initial Balance</td>
                                                        <td className="amount-col">-</td>
                                                        <td className="balance-col positive">{formatCurrency(0)}</td> {/* startBalance is 0 now */}
                                                        <td></td>
                                                        <td></td>
                                                    </tr>
                                                )}
                                                {currentItems.length === 0 && (
                                                    <tr>
                                                        <td colSpan="9" className="empty-state">No cheques available for this view.</td>
                                                    </tr>
                                                )}
                                                {currentItems.map((row, index) => (
                                                    <tr key={row.id} className={row.type === 'deposit' ? 'deposit-row' : ''}>
                                                        <td style={{ color: 'var(--text-light)', fontSize: '0.85em' }}>{indexOfFirstItem + index + 1}</td>
                                                        <td>{new Date(row.date).toLocaleDateString('en-IN')}</td>
                                                        <td style={{ color: 'var(--text-light)', fontSize: '0.9em' }}>{row.createdAt ? new Date(row.createdAt).toLocaleDateString('en-IN') : '-'}</td>
                                                        <td>{row.chequeNo || '-'}</td>
                                                        <td className={row.type === 'system-deposit' ? 'payee-col' : ''}>
                                                            {row.type === 'system-deposit' && <AlertCircle size={16} />}
                                                            {row.payee}
                                                        </td>
                                                        <td className={`amount-col ${row.type === 'system-deposit' || row.type === 'deposit' ? 'positive' : 'negative'}`}>
                                                            {row.type === 'system-deposit' || row.type === 'deposit' ? '+' : '-'}{formatCurrency(row.amount)}
                                                        </td>
                                                        <td className={`balance-col ${row.runningBalance > 0 ? 'positive' : row.runningBalance < 0 ? 'negative' : ''}`}>
                                                            {formatCurrency(row.runningBalance)}
                                                        </td>
                                                        <td>
                                                            {row.type === 'withdrawal' && (
                                                                <div className="status-toggle" onClick={() => handleToggleStatus(row)} style={{display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', width: 'fit-content'}}>
                                                                    <input type="checkbox" checked={row.status === 'cleared'} readOnly style={{cursor: 'pointer', margin: 0, accentColor: 'var(--success)'}} />
                                                                    <span className={`badge ${row.status === 'cleared' ? 'badge-success' : 'badge-warning'}`}>
                                                                        {row.status === 'cleared' ? 'Cleared' : 'Pending'}
                                                                    </span>
                                                                </div>
                                                            )}
                                                            {(row.type === 'deposit' || row.type === 'system-deposit') && (
                                                                <span className="badge badge-success">Completed</span>
                                                            )}
                                                        </td>
                                                        <td className="action-col">
                                                            {row.type !== 'system-deposit' && (
                                                                <div className="action-buttons">
                                                                    <button
                                                                        className="edit-btn"
                                                                        onClick={() => handleEditTransaction(row)}
                                                                        title="Edit Transaction"
                                                                    >
                                                                        <Pencil size={16} />
                                                                    </button>
                                                                    <button
                                                                        className="delete-btn"
                                                                        onClick={() => handleDeleteTransaction(row.id)}
                                                                        title="Delete Transaction"
                                                                    >
                                                                        <Trash2 size={16} />
                                                                    </button>
                                                                </div>
                                                            )}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                            
                            {/* Pagination Controls */}
                            {sortedRowOutput.length > 0 && !isLoading && activeTab !== 'summary' && (
                                <div className="pagination-controls" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '1rem', background: '#fff', borderTop: '1px solid #E2E8F0', borderBottomLeftRadius: '1rem', borderBottomRightRadius: '1rem' }}>
                                    <div style={{ color: 'var(--text-light)', fontSize: '0.9rem' }}>
                                        Showing {indexOfFirstItem + 1} to {Math.min(indexOfLastItem, sortedRowOutput.length)} of {sortedRowOutput.length} entries
                                    </div>
                                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                                        <button 
                                            onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))} 
                                            disabled={currentPage === 1}
                                            style={{ padding: '0.5rem 1rem', border: '1px solid #E2E8F0', borderRadius: '0.5rem', background: currentPage === 1 ? '#f8fafc' : '#fff', color: currentPage === 1 ? '#94a3b8' : 'var(--text)', cursor: currentPage === 1 ? 'not-allowed' : 'pointer' }}
                                        >
                                            Previous
                                        </button>
                                        <button 
                                            onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))} 
                                            disabled={currentPage === totalPages || totalPages === 0}
                                            style={{ padding: '0.5rem 1rem', border: '1px solid #E2E8F0', borderRadius: '0.5rem', background: currentPage === totalPages || totalPages === 0 ? '#f8fafc' : '#fff', color: currentPage === totalPages || totalPages === 0 ? '#94a3b8' : 'var(--text)', cursor: currentPage === totalPages || totalPages === 0 ? 'not-allowed' : 'pointer' }}
                                        >
                                            Next
                                        </button>
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                </section>
            </main>

            {/* Add/Edit Cheque Modal */}
            {showAddForm && (
                <div className="modal-overlay">
                    <div className="modal-content">
                        <div className="modal-header">
                            <h2>{editTxnId ? 'Edit Transaction' : 'New Transaction'}</h2>
                            <button className="close-btn" onClick={closeForm}>
                                <X size={24} />
                            </button>
                        </div>
                        <form onSubmit={handleAddCheque}>
                            <div className="form-group radio-group">
                                <label className="radio-label">
                                    <input
                                        type="radio"
                                        name="txnType"
                                        value="withdrawal"
                                        checked={newCheque.type === 'withdrawal'}
                                        onChange={(e) => setNewCheque({ ...newCheque, type: e.target.value })}
                                    />
                                    Cheque (Withdrawal)
                                </label>
                                <label className="radio-label">
                                    <input
                                        type="radio"
                                        name="txnType"
                                        value="deposit"
                                        checked={newCheque.type === 'deposit'}
                                        onChange={(e) => setNewCheque({ ...newCheque, type: e.target.value })}
                                    />
                                    Deposit
                                </label>
                            </div>
                            <div className="form-group">
                                <label>Date</label>
                                <input
                                    type="date"
                                    value={newCheque.date}
                                    onChange={(e) => setNewCheque({ ...newCheque, date: e.target.value })}
                                    required
                                />
                            </div>
                            <div className="form-group">
                                <label>Cheque Number (Optional)</label>
                                <input
                                    type="text"
                                    placeholder="e.g. 123456"
                                    value={newCheque.chequeNo}
                                    onChange={(e) => setNewCheque({ ...newCheque, chequeNo: e.target.value })}
                                />
                            </div>
                            <div className="form-group">
                                <label>{newCheque.type === 'withdrawal' ? 'Payee / Issued To' : 'Source / Description'}</label>
                                <input
                                    type="text"
                                    placeholder={newCheque.type === 'withdrawal' ? 'e.g. Electricity Board' : 'e.g. Salary'}
                                    value={newCheque.payee}
                                    onChange={(e) => setNewCheque({ ...newCheque, payee: e.target.value })}
                                    required
                                />
                            </div>
                            <div className="form-group">
                                <label>Amount (₹)</label>
                                <input
                                    type="number"
                                    min="1"
                                    placeholder="0"
                                    value={newCheque.amount}
                                    onChange={(e) => setNewCheque({ ...newCheque, amount: e.target.value })}
                                    required
                                />
                            </div>

                            <div className="form-actions">
                                <button type="button" className="btn-cancel" onClick={closeForm}>
                                    Cancel
                                </button>
                                <button type="submit" className="btn-save">
                                    {editTxnId ? <Save size={18} /> : <Plus size={18} />}
                                    {editTxnId ? 'Update Transaction' : 'Add Transaction'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Bulk Import (Excel Paste & Screenshot) Modal */}
            {showImportModal && (
                <div className="modal-overlay" onPaste={handleImportPaste}>
                    <div className="modal-content modal-content-wide">
                        <div className="modal-header">
                            <h2>Bulk Import Cheques (Excel or Screenshot)</h2>
                            <button className="close-btn" onClick={closeImportModal}>
                                <X size={24} />
                            </button>
                        </div>

                        <div className="import-methods-grid">
                            <div className="excel-paste-zone">
                                <div className="excel-paste-header">
                                    <h4>Copy & Paste from Excel / Sheets</h4>
                                    <span className="badge badge-success">100% Exact</span>
                                </div>
                                <textarea
                                    className="excel-paste-textarea"
                                    placeholder={"Copy rows in Excel (Ctrl+C) and paste here (Ctrl+V)...\nExample: 06-Dec  ₹32,615.00  9382  VISHAL AGENCIES"}
                                    value={excelPasteText}
                                    onChange={(e) => handleExcelTextChange(e.target.value)}
                                    rows={4}
                                />
                            </div>

                            <div
                                className={`cheque-upload-zone ${importDragActive ? 'drag-active' : ''}`}
                                onDragOver={(e) => { e.preventDefault(); setImportDragActive(true); }}
                                onDragLeave={(e) => { e.preventDefault(); setImportDragActive(false); }}
                                onDrop={handleImportDrop}
                                onClick={() => document.getElementById('bulk-cheque-file-input').click()}
                            >
                                {isImportScanning && (
                                    <div className="ocr-loader-overlay">
                                        <div className="ocr-spinner"></div>
                                        <span>Reading table entries from screenshot...</span>
                                    </div>
                                )}
                                <Upload size={24} className="cheque-upload-zone-icon" />
                                <h4>{importPreviewUrl ? 'Upload Another Screenshot' : 'Or Upload Screenshot'}</h4>
                                <p>Drag & drop an image, click to browse, or Ctrl+V an image</p>
                                <input
                                    type="file"
                                    id="bulk-cheque-file-input"
                                    style={{ display: 'none' }}
                                    accept="image/*"
                                    onChange={handleImportFileChange}
                                />
                            </div>
                        </div>

                        {importError && (
                            <div className="import-error-banner">
                                <AlertCircle size={18} />
                                <span>{importError}</span>
                            </div>
                        )}

                        {importPreviewUrl && (
                            <div className="import-image-preview">
                                <div className="import-image-preview-label">Uploaded Screenshot (Reference)</div>
                                <img src={importPreviewUrl} alt="Uploaded cheque table" />
                            </div>
                        )}

                        {(importRows.length > 0 || importPreviewUrl || excelPasteText.trim()) && (
                            <div className="import-preview-section">
                                <div className="import-toolbar">
                                    <div className="import-year-control">
                                        <label htmlFor="import-year-input">Assumed Year:</label>
                                        <input
                                            id="import-year-input"
                                            type="number"
                                            min="2000"
                                            max="2100"
                                            value={importYear}
                                            onChange={(e) => handleImportYearChange(e.target.value)}
                                        />
                                        {importSource && (
                                            <span className={`badge ${importSource === 'excel' ? 'badge-success' : 'badge-warning'}`}>
                                                {importSource === 'excel' ? 'Excel Paste' : 'Screenshot OCR'}
                                            </span>
                                        )}
                                    </div>
                                    <div className="import-toolbar-right">
                                        <span className="import-count-badge">
                                            {importRows.filter((r) => r.selected).length} of {importRows.length} selected
                                            {' • '}
                                            Total: {formatCurrency(
                                                importRows
                                                    .filter((r) => r.selected && parseFloat(r.amount) > 0)
                                                    .reduce((sum, r) => sum + parseFloat(r.amount), 0)
                                            )}
                                        </span>
                                        <button type="button" className="btn-add-row" onClick={addBlankImportRow}>
                                            <Plus size={14} /> Add Row
                                        </button>
                                    </div>
                                </div>

                                {importRows.length > 0 && (
                                    <div className="import-table-wrap">
                                        <table className="import-preview-table">
                                            <thead>
                                                <tr>
                                                    <th>
                                                        <input
                                                            type="checkbox"
                                                            checked={importRows.length > 0 && importRows.every((r) => r.selected)}
                                                            onChange={(e) => toggleAllImportRows(e.target.checked)}
                                                            title="Select / Deselect All"
                                                        />
                                                    </th>
                                                    <th>Date</th>
                                                    <th>Cheque No</th>
                                                    <th>Payee</th>
                                                    <th>Amount (₹)</th>
                                                    <th>Note</th>
                                                    <th></th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {importRows.map((row) => (
                                                    <tr key={row.tempId} className={!row.selected ? 'import-row-muted' : row.isDuplicate ? 'import-row-duplicate' : ''}>
                                                        <td>
                                                            <input
                                                                type="checkbox"
                                                                checked={row.selected}
                                                                onChange={(e) => updateImportRow(row.tempId, 'selected', e.target.checked)}
                                                            />
                                                        </td>
                                                        <td>
                                                            <input
                                                                type="date"
                                                                value={row.date}
                                                                onChange={(e) => updateImportRow(row.tempId, 'date', e.target.value)}
                                                            />
                                                        </td>
                                                        <td>
                                                            <input
                                                                type="text"
                                                                className="import-input-short"
                                                                value={row.chequeNo}
                                                                placeholder="Cheque No"
                                                                onChange={(e) => updateImportRow(row.tempId, 'chequeNo', e.target.value)}
                                                            />
                                                        </td>
                                                        <td>
                                                            <input
                                                                type="text"
                                                                className="import-input-payee"
                                                                value={row.payee}
                                                                placeholder="Payee name"
                                                                onChange={(e) => updateImportRow(row.tempId, 'payee', e.target.value)}
                                                            />
                                                        </td>
                                                        <td>
                                                            <input
                                                                type="number"
                                                                min="1"
                                                                step="any"
                                                                className="import-input-amount"
                                                                value={row.amount}
                                                                placeholder="0"
                                                                onChange={(e) => updateImportRow(row.tempId, 'amount', e.target.value)}
                                                            />
                                                        </td>
                                                        <td>
                                                            {row.isDuplicate ? (
                                                                <span className="badge badge-warning" title="Cheque number already exists in ledger">Duplicate</span>
                                                            ) : (
                                                                <span className="badge badge-success">New</span>
                                                            )}
                                                        </td>
                                                        <td>
                                                            <button
                                                                type="button"
                                                                className="delete-btn"
                                                                onClick={() => removeImportRow(row.tempId)}
                                                                title="Remove row"
                                                            >
                                                                <Trash2 size={15} />
                                                            </button>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="form-actions">
                            <button type="button" className="btn-cancel" onClick={closeImportModal} disabled={isImportSaving}>
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="btn-save"
                                disabled={isImportSaving || isImportScanning || importRows.filter((r) => r.selected && r.date && r.payee.trim() && parseFloat(r.amount) > 0).length === 0}
                                onClick={handleConfirmBulkImport}
                            >
                                <CheckCircle2 size={18} />
                                {isImportSaving
                                    ? 'Importing...'
                                    : `Import ${importRows.filter((r) => r.selected && r.date && r.payee.trim() && parseFloat(r.amount) > 0).length} Cheques`}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

export default App;
