const PDFDocument = require('pdfkit');
const fs = require('node:fs');
const path = require('node:path');

const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function words(n) {
  if (n < 20) return small[n];
  for (const [unit, label] of [[10000000,'crore'], [100000,'lakh'], [1000,'thousand'], [100,'hundred'], [10,'']]) {
    if (n < unit) continue;
    const count = Math.floor(n / unit);
    const prefix = label ? words(count) + ' ' + label : tens[count];
    return prefix + (n % unit ? ' ' + words(n % unit) : '');
  }
}

function amountWords(amount) {
  const total = Math.round(amount * 100);
  const rupees = Math.floor(total / 100);
  const paise = total % 100;
  let line = words(rupees) + (rupees === 1 ? ' rupee' : ' rupees');
  if (paise) line += ' and ' + words(paise) + (paise === 1 ? ' paisa' : ' paise');
  return line[0].toUpperCase() + line.slice(1) + ' only.';
}

module.exports = function paymentVoucher(v) {
  const doc = new PDFDocument({size:'A4', layout:'landscape', margin:36,
    info:{Title:'Payment Voucher ' + v.number, Author:'Vrata Tech Solutions Private Limited'}});
  const fonts = path.join(process.env.WINDIR || 'C:/Windows', 'Fonts');
  const regular = path.join(fonts,'times.ttf');
  const bold = path.join(fonts,'timesbd.ttf');
  const local = fs.existsSync(regular) && fs.existsSync(bold);
  doc.registerFont('body', local ? regular : 'Times-Roman');
  doc.registerFont('strong', local ? bold : 'Times-Bold');
  const width = doc.page.width - 72;
  const amount = (local ? '₹' : 'Rs. ') + Number(v.amount).toLocaleString('en-IN',
    {minimumFractionDigits:2, maximumFractionDigits:2});
  const date = String(v.date || '').slice(0,10).split('-').reverse().join('/');
  let y = 36;
  doc.lineWidth(0.65).strokeColor('#343434').fillColor('#171717');
  function reserve(height) {
    if (y + height > doc.page.height - 36) {
      doc.addPage();
      y = 36;
    }
  }
  function row(cells, widths, height, heading=false, size=11) {
    doc.font(heading ? 'strong' : 'body').fontSize(size);
    const heights = cells.map((s,i)=>doc.heightOfString(s, {width:widths[i]-16}));
    height = Math.max(height, ...heights.map(h=>h+14));
    reserve(height);
    let x = 36;
    cells.forEach((s,i)=>{
      const w = widths[i];
      if (heading) doc.rect(x,y,w,height).fill('#f2f2f2').fillColor('#171717');
      doc.rect(x,y,w,height).stroke();
      doc.text(s,x+8,y+(height-heights[i])/2,{width:w-16,align:heading?'center':'left'});
      x += w;
    });
    y += height;
  }
  row(['VRATA TECH SOLUTIONS PRIVATE LIMITED'],[width],36,true,16);
  row(['PAYMENT VOUCHER'],[width],29,true,13);
  row(['Employee Name: ' + (v.employee || '____________________'), 'Employee Code: ' + (v.employee_code || '____________')],[width*.62,width*.38],34,false,12);
  row(['Voucher No.  ' + v.number,'Date:  ' + date,'Amount:  ' + amount],[width*.42,width*.28,width*.30],32,false,12);
  row(['Amount in words',amountWords(v.amount)],[127,width-127],32,false,12);
  y += 16;
  row(['EXPENSE DETAILS'],[width],26,true);
  const cols = [84,142,49,125,width-500,100];
  row(['Date','Expense Head','Bill','Project Name','Description','Amount'],cols,29,true);
  const desc = [v.description,v.bill_available && v.bill_filename ? 'Bill: '+v.bill_filename : ''].filter(Boolean).join('\n');
  // Keep very long entries readable in a full-width continuation.
  const extra = [];
  const cells = [date,v.expense_head || '—',v.bill_available?'Yes':'No',v.project_name || '—',desc,amount];
  doc.font('body').fontSize(11);
  for (const i of [3,4]) {
    if (doc.heightOfString(cells[i],{width:cols[i]-16}) > 125) {
      extra.push((i===3?'Project Name':'Description')+' — '+cells[i]);
      cells[i]='See below';
    }
  }
  row(cells,cols,64);
  row(['Total',amount],[width-100,100],30,true,12);
  for (const item of extra) {
    doc.font('body').fontSize(11).text(item,36,y+10,{width});
    y = doc.y;
  }
  reserve(117);
  const baseline = Math.max(y+82, doc.page.height-82);
  doc.font('strong').fontSize(12);
  for (const [x,title] of [[58,'Employee Signature'],[doc.page.width-278,'Reporting Manager Signature']]) {
    doc.moveTo(x,baseline).lineTo(x+220,baseline).stroke();
    doc.text(title,x,baseline+8,{width:220,align:'center'});
  }
  return doc;
};
