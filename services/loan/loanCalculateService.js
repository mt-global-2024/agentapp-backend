/**
 * LoanCalculateService
 * Dedicated service for all Loan, EMI, Interest, and Schedule calculations.
 * This is the SINGLE SOURCE OF TRUTH for calculations across the system.
 */

class LoanCalculateService {
    /**
     * Standardized Date Formatting (YYYY-MM-DD)
     */
    formatDate(date) {
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }

    /**
     * Robust Month Adder
     */
    addMonths(date, months) {
        const result = new Date(date);
        const day = result.getDate();
        result.setMonth(result.getMonth() + months);
        if (result.getDate() !== day) {
            result.setDate(0);
        }
        return result;
    }

    /**
     * Calculate one-time charges
     */
    calculateCharges(principal, fees = {}) {
        const processingFee = principal * (parseFloat(fees.processingFeeRate || fees.processingFee) || 0) / 100;
        const documentationFee = parseFloat(fees.documentationFee || fees.legalFee) || 0;
        const insuranceAmount = principal * (parseFloat(fees.insuranceFeeRate || fees.insuranceCharges) || 0) / 100;

        // GST is typically applied on the service fees (Processing + Documentation)
        const taxableAmount = processingFee + documentationFee;
        const gst = taxableAmount * (parseFloat(fees.gstRate) || 0) / 100;

        return {
            processingFee: processingFee.toFixed(2),
            documentationFee: documentationFee.toFixed(2),
            insuranceAmount: insuranceAmount.toFixed(2),
            gst: gst.toFixed(2),
            totalCharges: (processingFee + documentationFee + insuranceAmount + gst).toFixed(2)
        };
    }

    /**
     * Main Calculation Engine
     */
    calculatePlan(data) {
        const {
            loanAmount,
            tenure,
            annualInterestRate,
            interestType, // "Reducing EMI" or "Flat EMI"
            emiPayout,     // "daily", "weekly", "fortnightly", "monthly", "quarterly"
        } = data;

        const principal = parseFloat(loanAmount);
        const tenureCount = parseInt(tenure);
        const rate = parseFloat(annualInterestRate);

        if (!principal || !tenureCount || !rate) {
            throw new Error("Missing required fields for calculation.");
        }

        let emiPlan = [];
        if (interestType === "Reducing EMI") {
            emiPlan = this.calculateReducingEMI(principal, tenureCount, rate, emiPayout, data.firstEmiDate);
        } else {
            emiPlan = this.calculateFlatEMI(principal, tenureCount, rate, emiPayout, data.firstEmiDate);
        }

        const totalPayable = emiPlan.reduce((sum, item) => sum + parseFloat(item.total), 0);
        const totalInterest = emiPlan.reduce((sum, item) => sum + parseFloat(item.interest), 0);
        const emiAmount = emiPlan.length > 0 ? emiPlan[0].total : 0;

        return {
            emiPlan,
            totalPayable: totalPayable.toFixed(2),
            totalInterest: totalInterest.toFixed(2),
            emiAmount: parseFloat(emiAmount).toFixed(2),
            principleEMI: emiPlan.length > 0 ? parseFloat(emiPlan[0].principal).toFixed(2) : 0,
            interestEMI: emiPlan.length > 0 ? parseFloat(emiPlan[0].interest).toFixed(2) : 0
        };
    }

    /**
     * Flat EMI Calculation Logic (Accurate Periodic Basis)
     */
    calculateFlatEMI(principal, tenure, interestRate, emiPayout, firstEmiDate) {
        let divisor = 1200; // Default to Monthly
        if (emiPayout === 'daily') divisor = 36500;
        else if (emiPayout === 'weekly') divisor = 5200;
        else if (emiPayout === 'fortnightly') divisor = 2600;
        else if (emiPayout === 'monthly') divisor = 1200;
        else if (emiPayout === 'quarterly') divisor = 400;

        const totalInterest = (principal * interestRate * tenure) / divisor;
        const totalPayable = principal + totalInterest;
        const emiAmount = totalPayable / tenure;

        const plan = [];
        let remainingPrincipal = principal;
        const principalPerEMI = principal / tenure;

        let baseDate = firstEmiDate ? new Date(firstEmiDate) : new Date();

        for (let i = 1; i <= tenure; i++) {
            let dueDate;
            let stepMultiplier = firstEmiDate ? i - 1 : i;

            if (emiPayout === 'monthly') {
                dueDate = this.addMonths(baseDate, stepMultiplier);
            } else if (emiPayout === 'quarterly') {
                dueDate = this.addMonths(baseDate, stepMultiplier * 3);
            } else {
                const step = emiPayout === 'weekly' ? 7 : emiPayout === 'fortnightly' ? 14 : 1;
                dueDate = new Date(baseDate);
                dueDate.setDate(dueDate.getDate() + (stepMultiplier * step));
            }

            const isLast = i === tenure;
            const currentPrincipal = isLast ? remainingPrincipal : principalPerEMI;
            const currentInterest = isLast ? (emiAmount - remainingPrincipal) : (emiAmount - principalPerEMI);

            plan.push({
                emiNo: i,
                date: this.formatDate(dueDate),
                dueDate: this.formatDate(dueDate),
                principal: currentPrincipal.toFixed(2),
                interest: currentInterest.toFixed(2),
                total: emiAmount.toFixed(2),
                balance: isLast ? "0.00" : (remainingPrincipal - currentPrincipal).toFixed(2)
            });

            remainingPrincipal = Math.max(0, remainingPrincipal - currentPrincipal);
        }
        return plan;
    }

    /**
     * Reducing EMI Calculation Logic (Periodic Amortization)
     */
    calculateReducingEMI(principal, tenure, interestRate, emiPayout, firstEmiDate) {
        let periodicRate;
        let stepDays = 1;

        if (emiPayout === 'daily') periodicRate = interestRate / 36500;
        else if (emiPayout === 'weekly') { periodicRate = interestRate / 5200; stepDays = 7; }
        else if (emiPayout === 'fortnightly') { periodicRate = interestRate / 2600; stepDays = 14; }
        else if (emiPayout === 'monthly') periodicRate = interestRate / 1200;
        else if (emiPayout === 'quarterly') { periodicRate = interestRate / 400; stepDays = 90; }
        else periodicRate = interestRate / 1200;

        const emi = (principal * periodicRate * Math.pow(1 + periodicRate, tenure)) / (Math.pow(1 + periodicRate, tenure) - 1);
        const emiAmount = emi;

        const plan = [];
        let balance = principal;
        let baseDate = firstEmiDate ? new Date(firstEmiDate) : new Date();

        for (let i = 1; i <= tenure; i++) {
            const isLast = i === tenure;
            const interestPart = balance * periodicRate;
            const principalPart = isLast ? balance : (emiAmount - interestPart);

            let dueDate;
            let stepMultiplier = firstEmiDate ? i - 1 : i;

            if (emiPayout === 'monthly') {
                dueDate = this.addMonths(baseDate, stepMultiplier);
            } else if (emiPayout === 'quarterly') {
                dueDate = this.addMonths(baseDate, stepMultiplier * 3);
            } else {
                dueDate = new Date(baseDate);
                dueDate.setDate(dueDate.getDate() + (stepMultiplier * stepDays));
            }

            plan.push({
                emiNo: i,
                date: this.formatDate(dueDate),
                dueDate: this.formatDate(dueDate),
                principal: principalPart.toFixed(2),
                interest: interestPart.toFixed(2),
                total: (principalPart + interestPart).toFixed(2),
                balance: (balance - principalPart).toFixed(2)
            });

            balance = Math.max(0, balance - principalPart);
        }
        return plan;
    }

    /**
     * Generate Database-Ready EMI Schedule
     * @param {object} data - Loan parameters
     * @returns {Array<Object>} emiSchedule
     */
    generateSchedule(data) {
        const { emiPlan } = this.calculatePlan(data);

        return emiPlan.map(item => ({
            sl: item.emiNo,
            dueDate: item.dueDate,
            principal: parseFloat(item.principal),
            interest: parseFloat(item.interest),
            amount: parseFloat(item.total),
            paidAmount: 0,
            paidPrincipal: 0,
            paidInterest: 0,
            penalty: 0,
            status: 'unpaid'
        }));
    }
    /**
     * Calculate Foreclosure Details
      * Pure calculation function that doesn't interact with DB.
      * @param {object} loanData - The loan document data
      * @param {string} closingDate - Date of foreclosure (YYYY-MM-DD)
      * @returns {object} calculation breakdown and totals
      */
    calculateForeclosureDetails(loanData, closingDate) {
        const disbursement = parseFloat(loanData.disbursement || loanData.loanAmount || 0);
        const principalBase = parseFloat(loanData.loanAmount || loanData.disbursement || 0);
        const totalEMI = parseInt(loanData.totalEMI || loanData.emiCount || 0);
        
        const mapIntervalToPayout = (interval) => {
            if (!interval) return 'monthly';
            const clean = interval.trim().toLowerCase();
            if (clean.startsWith('week')) return 'weekly';
            if (clean.startsWith('month')) return 'monthly';
            if (clean.startsWith('day')) return 'daily';
            if (clean.startsWith('fortnight')) return 'fortnightly';
            if (clean.startsWith('quarter')) return 'quarterly';
            return clean;
        };

        const rawInterval = loanData.emiCollection || loanData.planDetails?.emiMode || loanData.planDetails?.emiInterval || 'month';
        const emiInterval = mapIntervalToPayout(rawInterval);
        const firstEmiDate = loanData.firstEmiDate || loanData.disbursementDate || loanData.openingDate || loanData.loanDate || '';

        // 1. Reconstruct the true schedule using plan details
        const dataForPlan = {
            loanAmount: principalBase,
            tenure: totalEMI,
            annualInterestRate: parseFloat(loanData.planDetails?.interestRate || 0),
            interestType: loanData.planDetails?.calculationMethod === 'REDUCING' ? 'Reducing EMI' : 'Flat EMI',
            emiPayout: emiInterval,
            firstEmiDate: firstEmiDate
        };

        let emiPlan = [];
        let planResult = null;
        try {
            planResult = this.calculatePlan(dataForPlan);
            emiPlan = planResult.emiPlan || [];
        } catch (err) {
            console.error("Failed to reconstruct schedule:", err);
        }

        const emiAmount = emiPlan.length > 0 ? parseFloat(emiPlan[0].total) : parseFloat(loanData.emiAmount || 0);

        // 2. Allocate currentPaidTotal sequentially over the reconstructed schedule
        const totalPaidAmount = parseFloat(loanData.currentPaidTotal) || 0;
        let remainingPaid = totalPaidAmount;
        let calculatedPaidPrincipal = 0;
        let calculatedPaidInterest = 0;

        const emiPayments = emiPlan.map(emi => {
            const scheduledP = parseFloat(emi.principal) || 0;
            const scheduledI = parseFloat(emi.interest) || 0;
            const scheduledTotal = scheduledP + scheduledI;

            let paidP = 0;
            let paidI = 0;

            if (remainingPaid >= scheduledTotal) {
                paidP = scheduledP;
                paidI = scheduledI;
                remainingPaid -= scheduledTotal;
            } else if (remainingPaid > 0) {
                // Interest first, then principal
                paidI = Math.min(remainingPaid, scheduledI);
                remainingPaid -= paidI;
                if (remainingPaid > 0) {
                    paidP = remainingPaid;
                    remainingPaid = 0;
                }
            }

            calculatedPaidPrincipal += paidP;
            calculatedPaidInterest += paidI;

            return {
                emiNo: emi.emiNo,
                dueDate: emi.dueDate,
                scheduledP,
                scheduledI,
                scheduledTotal,
                paidP,
                paidI,
                status: (paidP + paidI) >= (scheduledTotal - 0.01) ? 'paid' : (paidP + paidI) > 0 ? 'partial' : 'unpaid'
            };
        });

        // 3. Outstanding Principal (Principal Base minus calculated paid principal)
        const outstandingPrincipal = Math.max(0, principalBase - calculatedPaidPrincipal);

        // 4. Determine expected EMIs and overdue interest by checking the generated plan's dueDates.
        let overdueInterest = 0;
        let overdueAmount = 0;
        let expectedEMIs = 0;

        for (let i = 0; i < emiPayments.length; i++) {
            const payment = emiPayments[i];
            if (payment.dueDate <= closingDate) {
                expectedEMIs++;
                const unpaidEMI = Math.max(0, payment.scheduledTotal - (payment.paidP + payment.paidI));
                overdueAmount += unpaidEMI;

                const unpaidInterest = Math.max(0, payment.scheduledI - payment.paidI);
                overdueInterest += unpaidInterest;
            }
        }

        // Retrieve dynamic settings
        const gstRate = parseFloat(loanData.planDetails?.gstRate) || 0;
        
        // --- Foreclosure Charge Calculation ---
        // New fields: foreclosureChargeType ('fixed' or 'percentage'),
        //   foreclosurePercentageOn ('loanAmount', 'pendingTotal', 'pendingPrincipal'),
        //   foreclosureChargeValue (the value: ₹ amount or % rate)
        // Legacy fallback: foreclosureRate / foreclosureChargeRate (always % on outstanding principal)
        const foreclosureChargeType = loanData.planDetails?.foreclosureChargeType || '';
        const foreclosurePercentageOn = loanData.planDetails?.foreclosurePercentageOn || 'pendingPrincipal';
        const foreclosureChargeValue = parseFloat(loanData.planDetails?.foreclosureChargeValue || 0);
        
        // Legacy fallback
        const legacyRate = parseFloat(loanData.planDetails?.foreclosureRate || loanData.planDetails?.foreclosureChargeRate || 0);
        
        const to2Dec = (val) => parseFloat(parseFloat(val || 0).toFixed(2));

        let foreclosureChargesBase = 0;
        
        if (foreclosureChargeType === 'fixed') {
            // Fixed amount charge
            foreclosureChargesBase = to2Dec(foreclosureChargeValue);
        } else if (foreclosureChargeType === 'percentage') {
            // Percentage-based charge
            let baseAmount = 0;
            if (foreclosurePercentageOn === 'sanctionedAmount' || foreclosurePercentageOn === 'loanAmount') {
                baseAmount = principalBase; // Sanctioned Amount
            } else if (foreclosurePercentageOn === 'disbursementAmount') {
                baseAmount = disbursement; // Disbursement Amount
            } else if (foreclosurePercentageOn === 'pendingTotal') {
                // Pending total = unpaid principal + unpaid interest
                const totalPayableCalc = planResult ? parseFloat(planResult.totalPayable) : (totalEMI * emiAmount);
                baseAmount = Math.max(0, totalPayableCalc - totalPaidAmount);
            } else {
                // Default: pendingPrincipal (outstanding principal)
                baseAmount = outstandingPrincipal;
            }
            foreclosureChargesBase = to2Dec(baseAmount * foreclosureChargeValue / 100);
        } else if (legacyRate > 0) {
            // Legacy fallback: percentage on outstanding principal
            foreclosureChargesBase = to2Dec(outstandingPrincipal * legacyRate / 100);
        }
        
        let closureChargeDesc = '';
        if (foreclosureChargeType === 'fixed') {
            closureChargeDesc = 'Fixed';
        } else if (foreclosureChargeType === 'percentage') {
            let chargeOnLabel = 'Pending Principal';
            if (foreclosurePercentageOn === 'sanctionedAmount' || foreclosurePercentageOn === 'loanAmount') {
                chargeOnLabel = 'Sanctioned Amt';
            } else if (foreclosurePercentageOn === 'disbursementAmount') {
                chargeOnLabel = 'Disbursed Amt';
            } else if (foreclosurePercentageOn === 'pendingTotal') {
                chargeOnLabel = 'Pending Total';
            }
            closureChargeDesc = `${foreclosureChargeValue}% of ${chargeOnLabel}`;
        } else if (legacyRate > 0) {
            closureChargeDesc = `${legacyRate}% of Pending Principal`;
        } else {
            closureChargeDesc = '0.00';
        }
        
        const gstOnForeclosureCharges = to2Dec(foreclosureChargesBase * gstRate / 100);

        const breakdown = {
            outstandingPrincipal: to2Dec(outstandingPrincipal),
            overdueInterest: to2Dec(overdueInterest),
            foreclosureCharges: foreclosureChargesBase,
            gstRate,
            gstOnForeclosureCharges,
            totalForeclosureCharges: to2Dec(foreclosureChargesBase + gstOnForeclosureCharges),
            closureChargeDesc
        };

        const totalPayableVal = planResult ? parseFloat(planResult.totalPayable) : (totalEMI * emiAmount);
        const totalUnpaidVal = Math.max(0, totalPayableVal - totalPaidAmount);
        const totalMandatoryPaidVal = outstandingPrincipal + foreclosureChargesBase + gstOnForeclosureCharges;

        return {
            loanNo: loanData.loanNo || '',
            borrowerName: '',
            scheme: loanData.planDetails?.name || 'N/A',
            disbursement,
            openDate: firstEmiDate,
            totalEMI,
            paidEMI: emiPayments.filter(e => e.status === 'paid').length,
            
            // Requested fields
            loanAmount: to2Dec(parseFloat(loanData.loanAmount) || disbursement),
            disbursementAmount: to2Dec(disbursement),
            totalPayable: to2Dec(totalPayableVal),
            currentPaidAmount: to2Dec(totalPaidAmount),
            paidPrincipal: to2Dec(calculatedPaidPrincipal),
            paidInterest: to2Dec(calculatedPaidInterest),
            totalUnpaid: to2Dec(totalUnpaidVal),
            unpaidPrincipal: to2Dec(outstandingPrincipal),
            unpaidInterest: to2Dec(totalUnpaidVal - outstandingPrincipal),
            closureCharge: foreclosureChargesBase,
            closureChargeGST: gstOnForeclosureCharges,
            closureChargeDesc,
            totalMandatoryPaid: to2Dec(totalMandatoryPaidVal),

            breakdown,
            grossTotal: to2Dec(outstandingPrincipal + overdueInterest + foreclosureChargesBase + gstOnForeclosureCharges),
            netPayableAmount: to2Dec(totalMandatoryPaidVal)
        };
    }

    /**
     * Centralized 2-Stage Repayment Waterfall Engine
     * Production-proven logic:
     * Stage 1: Macro Split (totalAmount -> interestAmount & principleAmount)
     * Stage 2: Schedule Allocation (remainingP & remainingI -> emiSchedule)
     *
     * @param {Object} accountData Loan account document data
     * @param {Object} transactionInfo Repayment transaction payload (lateFee, totalAmount/amount, etc.)
     * @param {number} inputAmount Total collection amount paid
     * @returns {Object} Repayment split calculations and ready-to-save updateData
     */
    calculateWaterfallRepayment(accountData, transactionInfo = {}, inputAmount = 0) {
        const lateFee = parseFloat(transactionInfo.lateFee || 0);
        const totalPaid = Math.max(0, parseFloat(inputAmount || transactionInfo.amount || transactionInfo.totalAmount || 0));
        const amount = Math.max(0, totalPaid - lateFee);

        const emiAmount = parseFloat(accountData.emiAmount || 0);
        const interestEMI = parseFloat(accountData.interestEMI || 0);
        const previousPartialDueAmount = parseFloat(accountData.partialEmiDueAmount || 0);

        let emiCollection = 0;
        let newPartialEmiDueAmount = 0;
        let interestAmount = 0;
        let principleAmount = 0;

        // --- STAGE 1: MACRO ALLOCATION ---
        if (emiAmount > 0 && amount > 0) {
            const effectiveDue = (previousPartialDueAmount > 0) ? previousPartialDueAmount : emiAmount;
            const paidInCurrentSlot = Math.max(0, emiAmount - effectiveDue);
            const interestOwedForCurrentSlot = Math.max(0, interestEMI - paidInCurrentSlot);

            let interestFromThisPayment = Math.min(amount, interestOwedForCurrentSlot);

            if (amount >= effectiveDue) {
                const surplus = amount - effectiveDue;
                emiCollection = 1 + Math.floor(surplus / emiAmount);

                const nextEmiSurplus = surplus % emiAmount;
                const fullNextEmis = Math.floor(surplus / emiAmount);
                const additionalInterest = (fullNextEmis * interestEMI) + Math.min(nextEmiSurplus, interestEMI);

                interestAmount = interestFromThisPayment + additionalInterest;
                principleAmount = amount - interestAmount;

                const leftOverInLastEMI = surplus % emiAmount;
                newPartialEmiDueAmount = leftOverInLastEMI > 0 ? parseFloat((emiAmount - leftOverInLastEMI).toFixed(2)) : 0;
            } else {
                emiCollection = 0;
                interestAmount = interestFromThisPayment;
                principleAmount = amount - interestAmount;
                newPartialEmiDueAmount = parseFloat((effectiveDue - amount).toFixed(2));
            }
        } else {
            interestAmount = 0;
            principleAmount = amount;
            emiCollection = 0;
            newPartialEmiDueAmount = previousPartialDueAmount;
        }

        interestAmount = parseFloat(interestAmount.toFixed(2));
        principleAmount = parseFloat(principleAmount.toFixed(2));

        // --- STAGE 2: SCHEDULE ALLOCATION ---
        let updatedEmiSchedule = null;
        let remainingP = principleAmount;
        let remainingI = interestAmount;

        if (Array.isArray(accountData.emiSchedule) && accountData.emiSchedule.length > 0) {
            updatedEmiSchedule = accountData.emiSchedule.map(emi => {
                if (emi.status === 'paid') return { ...emi };

                const pEMI = parseFloat(emi.principal ?? emi.principle ?? accountData.principleEMI ?? accountData.principalEMI ?? 0);
                const iEMI = parseFloat(emi.interest ?? accountData.interestEMI ?? 0);
                const emiTotal = parseFloat(emi.amount ?? (pEMI + iEMI));

                const currentPaidP = parseFloat(emi.paidPrincipal || 0);
                const currentPaidI = parseFloat(emi.paidInterest || 0);

                const neededP = Math.max(0, pEMI - currentPaidP);
                const neededI = Math.max(0, iEMI - currentPaidI);

                const appliedP = Math.min(remainingP, neededP);
                const appliedI = Math.min(remainingI, neededI);

                remainingP = parseFloat((remainingP - appliedP).toFixed(2));
                remainingI = parseFloat((remainingI - appliedI).toFixed(2));

                const newPaidP = parseFloat((currentPaidP + appliedP).toFixed(2));
                const newPaidI = parseFloat((currentPaidI + appliedI).toFixed(2));
                const newTotalPaid = parseFloat((newPaidP + newPaidI).toFixed(2));

                let newStatus = 'unpaid';
                if (newTotalPaid >= emiTotal - 0.05) {
                    newStatus = 'paid';
                } else if (newTotalPaid > 0) {
                    newStatus = 'partial';
                }

                return {
                    ...emi,
                    paidPrincipal: newPaidP,
                    paidInterest: newPaidI,
                    paidAmount: newTotalPaid,
                    status: newStatus
                };
            });

            // Handle advance spillover for any leftover principal
            if (remainingP > 0) {
                for (let emi of updatedEmiSchedule) {
                    if (emi.status !== 'paid') {
                        emi.paidPrincipal = parseFloat((emi.paidPrincipal + remainingP).toFixed(2));
                        emi.paidAmount = parseFloat((emi.paidAmount + remainingP).toFixed(2));
                        const emiTotal = parseFloat(emi.amount || (emi.paidPrincipal + emi.paidInterest));
                        if (emi.paidAmount >= emiTotal - 0.05) emi.status = 'paid';
                        remainingP = 0;
                        break;
                    }
                }
                if (remainingP > 0 && updatedEmiSchedule.length > 0) {
                    const lastEmi = updatedEmiSchedule[updatedEmiSchedule.length - 1];
                    lastEmi.paidPrincipal = parseFloat((lastEmi.paidPrincipal + remainingP).toFixed(2));
                    lastEmi.paidAmount = parseFloat((lastEmi.paidAmount + remainingP).toFixed(2));
                    remainingP = 0;
                }
            }
        }

        const currentPaidEMI = (parseFloat(accountData.paidEMI) || 0) + emiCollection;
        const totalEMI = parseFloat(accountData.totalEMI || accountData.emiCount || 0);

        const newPaidEMICount = updatedEmiSchedule
            ? updatedEmiSchedule.filter(e => e.status === 'paid').length
            : currentPaidEMI;

        const isClosed = updatedEmiSchedule
            ? (newPaidEMICount >= totalEMI || updatedEmiSchedule.every(e => e.status === 'paid'))
            : (currentPaidEMI >= totalEMI && newPartialEmiDueAmount <= 0.05);

        const currentPaidPrincipal = parseFloat(((parseFloat(accountData.currentPaidPrincipal) || 0) + principleAmount).toFixed(2));
        const currentPaidInterest = parseFloat(((parseFloat(accountData.currentPaidInterest) || 0) + interestAmount).toFixed(2));
        const currentPaidTotal = parseFloat(((parseFloat(accountData.currentPaidTotal) || 0) + totalPaid).toFixed(2));
        const paidPenalty = parseFloat(((parseFloat(accountData.paidPenalty) || 0) + lateFee).toFixed(2));

        const updateData = {
            paidEMI: updatedEmiSchedule ? newPaidEMICount : currentPaidEMI,
            partialEmiDueAmount: parseFloat(newPartialEmiDueAmount.toFixed(2)),
            closed: isClosed,
            status: isClosed ? 'closed' : 'disbursed',
            currentPaidPrincipal,
            currentPaidInterest,
            currentPaidTotal,
            paidPenalty,
            lastRepaymentDate: new Date().toISOString().slice(0, 10),
            updatedAt: new Date().toISOString()
        };

        if (updatedEmiSchedule) {
            updateData.emiSchedule = updatedEmiSchedule;
        }

        return {
            emiCollection,
            interestAmount,
            principleAmount,
            lateFeePaid: lateFee,
            newPartialEmiDueAmount: parseFloat(newPartialEmiDueAmount.toFixed(2)),
            isClosed,
            currentPaidEMI: updateData.paidEMI,
            updateData
        };
    }
}

module.exports = new LoanCalculateService();
